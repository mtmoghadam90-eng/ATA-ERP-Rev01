import { Prisma } from "@prisma/client";
import { getDb } from "../../db";
import type { AuthUser } from "../../auth";
import { BALE_MODES, CHANNELS, SMS_PROVIDERS, looksLikeMobile, normalizeSenderLine, smsProviderOf } from "../../../utils/messaging";
import { processQueue, queueMessage } from "./messageService";
import { inboundSummary, parseBaleUpdate, parseKavenegarMessage, type ParsedInbound } from "../../../utils/inbound";
import { baleUpdates, normalizeMobile as normalizeSmsMobile, readKavenegarInbox, type BaleConfig, type SmsConfig } from "./drivers";
import { normalizeMobile } from "../customerService";
import { notifyModuleResponsible } from "../notificationService";
import { afterCommit } from "../../afterCommit";
import { ListQuery, ListResult, buildResult, paginationArgs } from "../../listing";

/**
 * The LAN server polls Bale and Kavenegar. Each provider's message ID is
 * stored once under its own channel.
 *
 * The bot is the بازو Safir sends through, so a customer answering a Safir
 * message answers the bot. This server sits on a LAN nothing outside can
 * reach, so a webhook is unavailable in principle and the bot is **polled**
 * (`getUpdates`), once a minute, the way the exchange rates and the website's
 * requests are. Each update is stored once — the unique `(channel, updateId)`
 * key decides — and the offset handed back to Bale is what consumes it there.
 *
 * Who wrote is matched to a customer three ways, in order: a customer whose
 * `baleChatId` is this chat; a phone the sender shared («ارسال شماره») matched
 * on `mobileNormalized`, which also fills an empty `baleChatId` so the next
 * message matches by chat; and an earlier message from the same chat somebody
 * already linked. Anything else is «ناشناس» until a person links it.
 */

let inFlight: Promise<InboxPollReport> | null = null;
let recoveringRecentSms = false;
let nextOffset: number | null = null;

interface InboxChannelPoll {
  at: string;
  ok: boolean;
  received: number;
  error: string | null;
  configured: boolean;
}

export interface InboxPollReport {
  bale: InboxChannelPoll;
  sms: InboxChannelPoll | null;
}
let lastReport: InboxPollReport | null = null;
export const inboxPollReport = (): InboxPollReport | null => lastReport;

async function botConfig(): Promise<BaleConfig | null> {
  const row = await getDb().messageProvider.findUnique({ where: { channel: CHANNELS.BALE } });
  if (!row) return null;
  let config: BaleConfig = {};
  try { config = JSON.parse(row.config ?? "{}") as BaleConfig; } catch { config = {}; }
  return config.botToken ? config : null;
}

async function customerFor(parsed: ParsedInbound): Promise<string | null> {
  const db = getDb();
  const byChat = await db.customer.findFirst({ where: { baleChatId: parsed.chatId }, select: { id: true } });
  if (byChat) return byChat.id;
  const mobile = normalizeMobile(parsed.phone);
  if (mobile) {
    const byPhone = await db.customer.findFirst({
      where: { mobileNormalized: mobile }, select: { id: true, baleChatId: true },
    });
    if (byPhone) {
      if (!byPhone.baleChatId) {
        await db.customer.update({ where: { id: byPhone.id }, data: { baleChatId: parsed.chatId } });
      }
      return byPhone.id;
    }
  }
  const earlier = await db.inboundMessage.findFirst({
    where: { channel: CHANNELS.BALE, chatId: parsed.chatId, customerId: { not: null } },
    orderBy: { receivedAt: "desc" },
    select: { customerId: true },
  });
  return earlier?.customerId ?? null;
}

/** A manual check also recovers recent messages read in the provider panel. */
export function pollInbox(recoverRecentSms = false): Promise<InboxPollReport> {
  if (inFlight) {
    if (recoverRecentSms && !recoveringRecentSms) return inFlight.then(() => pollInbox(true));
    return inFlight;
  }
  recoveringRecentSms = recoverRecentSms;
  inFlight = runPoll(recoverRecentSms).finally(() => { inFlight = null; });
  return inFlight;
}

async function runPoll(recoverRecentSms: boolean): Promise<InboxPollReport> {
  const at = new Date().toISOString();
  const [bale, sms] = await Promise.all([
    pollBale(at).catch(() => ({
      at, configured: true, ok: false, received: 0, error: "ثبت پیام‌های دریافتی بله ممکن نشد.",
    })),
    pollSms(at, recoverRecentSms).catch(() => ({
      at, configured: true, ok: false, received: 0, error: "خواندن تنظیمات دریافت پیامک ممکن نشد.",
    })),
  ]);
  lastReport = { bale, sms };
  return lastReport;
}

async function storeInbound(data: Prisma.InboundMessageUncheckedCreateInput) {
  const db = getDb();
  let row;
  try {
    row = await db.inboundMessage.create({ data });
  } catch (err) {
    if ((err as { code?: string })?.code !== "P2002") throw err;
    return false;
  }
  await afterCommit("inbound notice", async () => {
    const customer = row.customerId
      ? await db.customer.findUnique({ where: { id: row.customerId }, select: { companyName: true, firstName: true, lastName: true } })
      : null;
    const who = customer
      ? (customer.companyName || `${customer.firstName ?? ""} ${customer.lastName ?? ""}`.trim())
      : (row.senderName || row.senderUsername || row.phone || "ناشناس");
    const title = row.channel === CHANNELS.SMS ? "پیامک جدید" : "پیام جدید در بله";
    await notifyModuleResponsible("messaging", `${title} از «${who}»`, inboundSummary(row), null, null);
  });
  return true;
}

async function pollBale(at: string): Promise<InboxChannelPoll> {
  const config = await botConfig();
  if (!config) {
    return { at, ok: true, received: 0, error: null, configured: false };
  }
  const db = getDb();
  if (nextOffset === null) {
    const top = await db.inboundMessage.aggregate({ where: { channel: CHANNELS.BALE }, _max: { updateId: true } });
    nextOffset = top._max.updateId !== null ? Number(top._max.updateId) + 1 : null;
  }
  const answer = await baleUpdates(config, nextOffset);
  if (!answer.ok) {
    return { at, ok: false, received: 0, error: answer.error ?? "خواندن پیام‌های بله ممکن نشد.", configured: true };
  }

  let received = 0;
  for (const update of answer.updates) {
    const id = Number((update as { update_id?: unknown })?.update_id);
    if (Number.isFinite(id)) nextOffset = Math.max(nextOffset ?? 0, id + 1);
    const parsed = parseBaleUpdate(update);
    if (!parsed) continue;
    const { sentAt, ...message } = parsed;
    const stored = await storeInbound({
      ...message,
      channel: CHANNELS.BALE,
      updateId: BigInt(parsed.updateId),
      customerId: await customerFor(parsed),
      receivedAt: sentAt ?? new Date(),
    });
    if (stored) received += 1;
  }
  return { at, ok: true, received, error: null, configured: true };
}

const SMS_LOOKBACK_SECONDS = 2 * 24 * 60 * 60;
const SMS_READ_OVERLAP_SECONDS = 5 * 60;
let smsSyncedThrough: { line: string; time: number } | null = null;

async function smsCustomerFor(chatId: string, phone: string): Promise<string | null> {
  const db = getDb();
  const earlier = await db.inboundMessage.findFirst({
    where: { channel: CHANNELS.SMS, chatId, customerId: { not: null } },
    orderBy: { receivedAt: "desc" },
    select: { customerId: true },
  });
  if (earlier?.customerId) return earlier.customerId;
  const mobile = normalizeMobile(phone);
  if (!mobile || !/^9\d{9}$/.test(mobile)) return null;
  const matches = await db.customer.findMany({ where: { mobileNormalized: mobile }, select: { id: true }, take: 2 });
  return matches.length === 1 ? matches[0].id : null;
}

async function pollSms(at: string, recoverRecent: boolean): Promise<InboxChannelPoll | null> {
  const db = getDb();
  const provider = await db.messageProvider.findUnique({ where: { channel: CHANNELS.SMS } });
  if (!provider?.active) return null;
  let config: SmsConfig;
  try { config = JSON.parse(provider.config ?? "{}") || {}; } catch { config = {}; }
  if (smsProviderOf(config) !== SMS_PROVIDERS.KAVENEGAR) return null;

  const apiKey = String(config.apiKey ?? "").trim();
  const line = normalizeSenderLine(config.senderNumber);
  if (!apiKey || !/^\d{1,30}$/.test(line)) {
    return {
      at, ok: false, received: 0, configured: false,
      error: "برای دریافت پیامک، کلید API و شماره خط دارای قابلیت دریافت را در تنظیمات کاوه‌نگار ثبت کنید.",
    };
  }

  const to = Math.floor(new Date(at).getTime() / 1000);
  const earliest = to - SMS_LOOKBACK_SECONDS;
  const readFrom = !recoverRecent && smsSyncedThrough?.line === line
    ? Math.max(earliest, Math.min(to, smsSyncedThrough.time) - SMS_READ_OVERLAP_SECONDS)
    : earliest;
  let received = 0;
  const failed = (error: string) => {
    smsSyncedThrough = null;
    return { at, ok: false, received, error, configured: true };
  };

  // Receive drains unread messages. A separate read-history scan recovers
  // interrupted requests and messages already opened in the provider panel.
  let skipped = false;
  try {
    for (const read of [false, true]) {
      let paged = read;
      for (let batch = 1; read || batch <= 5; batch += 1) {
        const range = { from: read ? readFrom : earliest, to, page: read ? batch : 1 };
        let result = await readKavenegarInbox(config, { line, read, window: paged ? range : undefined });
        if (batch === 1 && result.ok === false && (result.status === 404 || result.status === 426)) {
          paged = !paged;
          result = await readKavenegarInbox(config, { line, read, window: paged ? range : undefined });
        }
        if (result.ok === false) return failed(result.error);
        const messages = result.entries.map((entry) => parseKavenegarMessage(entry, line)).filter((message) => message !== null);
        skipped ||= messages.length !== result.entries.length;
        if (messages.length) {
          const stored = await db.inboundMessage.findMany({
            where: { channel: CHANNELS.SMS, updateId: { in: messages.map((message) => message.updateId) } },
            select: { updateId: true },
          });
          const known = new Set(stored.map((row) => row.updateId));
          for (const message of messages) {
            if (known.has(message.updateId)) continue;
            const mobile = normalizeMobile(message.phone);
            const sender = mobile && /^9\d{9}$/.test(mobile) ? `0${mobile}` : message.phone;
            const chatId = `sms:${sender}`;
            if (await storeInbound({
              channel: CHANNELS.SMS, chatId, updateId: message.updateId, kind: "TEXT",
              text: message.text, phone: sender, receivedAt: message.receivedAt ?? new Date(at),
              customerId: await smsCustomerFor(chatId, sender),
            })) received += 1;
            known.add(message.updateId);
          }
        }
        if (!result.hasMore || (read && !paged)) break;
      }
    }
  } catch {
    return failed("ثبت پیامک‌های دریافتی در صندوق ممکن نشد.");
  }
  smsSyncedThrough = { line, time: to };
  if (skipped) return {
    at, ok: false, received, configured: true,
    error: "کاوه‌نگار پیامک برگرداند، اما اطلاعات بعضی پیام‌ها برای ثبت در صندوق معتبر نبود.",
  };
  return { at, ok: true, received, error: null, configured: true };
}

/* -------------------------------- reading -------------------------------- */

export const INBOX_SORTABLE = ["receivedAt"] as const;

export interface InboxRow {
  id: string;
  channel: string;
  chatId: string;
  senderName: string | null;
  senderUsername: string | null;
  phone: string | null;
  kind: string;
  text: string | null;
  fileName: string | null;
  customerId: string | null;
  customerName: string | null;
  receivedAt: Date;
  readAt: Date | null;
  readByName: string | null;
}

export async function listInbox(
  q: ListQuery,
  filters: { unread?: boolean; customerId?: string | null; chatId?: string | null },
): Promise<ListResult<InboxRow> & { unread: number; replies: InboxReply[] }> {
  const db = getDb();
  const where: Prisma.InboundMessageWhereInput = {};
  if (filters.unread) where.readAt = null;
  if (filters.customerId) where.customerId = filters.customerId;
  if (filters.chatId) where.chatId = filters.chatId;
  const [rows, total, unread] = await Promise.all([
    db.inboundMessage.findMany({ where, orderBy: { receivedAt: "desc" }, ...paginationArgs(q) }),
    db.inboundMessage.count({ where }),
    db.inboundMessage.count({ where: { readAt: null } }),
  ]);
  const ids = [...new Set(rows.map((r) => r.customerId).filter((x): x is string => !!x))];
  const customers = ids.length
    ? await db.customer.findMany({ where: { id: { in: ids } }, select: { id: true, companyName: true, firstName: true, lastName: true } })
    : [];
  const names = new Map(customers.map((c) => [c.id, c.companyName || `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim()]));
  const out: InboxRow[] = rows.map((r) => ({
    id: r.id, channel: r.channel, chatId: r.chatId, senderName: r.senderName, senderUsername: r.senderUsername,
    phone: r.phone, kind: r.kind, text: r.text, fileName: r.fileName,
    customerId: r.customerId, customerName: r.customerId ? names.get(r.customerId) ?? null : null,
    receivedAt: r.receivedAt, readAt: r.readAt, readByName: r.readByName,
  }));
  const replies = await repliesForChats(out);
  return { ...buildResult(out, total, q), unread, replies };
}

export async function unreadInboxCount(): Promise<number> {
  return getDb().inboundMessage.count({ where: { readAt: null } });
}

/** Marks messages read: the ids given, or every unread one when none are. */
export async function markInboxRead(ids: string[] | null, user: AuthUser): Promise<number> {
  const where: Prisma.InboundMessageWhereInput = { readAt: null };
  if (ids) where.id = { in: ids };
  const result = await getDb().inboundMessage.updateMany({
    where, data: { readAt: new Date(), readByName: user.fullName ?? null },
  });
  return result.count;
}

/**
 * Says which customer a chat is: every message from it is filed under them,
 * and the customer's empty `baleChatId` is filled so the next one matches on
 * its own. A chat id already on another customer is left alone.
 */
export async function linkInboxChat(chatId: string, customerId: string): Promise<{ ok: boolean; error: string | null; linked: number }> {
  const db = getDb();
  const customer = await db.customer.findUnique({ where: { id: customerId }, select: { id: true, baleChatId: true } });
  if (!customer) return { ok: false, error: "مشتری یافت نشد.", linked: 0 };
  const linked = await db.$transaction(async (tx) => {
    const n = (await tx.inboundMessage.updateMany({ where: { chatId }, data: { customerId } })).count;
    if (!customer.baleChatId) {
      const bale = n > 0 && await tx.inboundMessage.findFirst({
        where: { chatId, channel: CHANNELS.BALE }, select: { id: true },
      });
      if (bale) {
        const taken = await tx.customer.findFirst({ where: { baleChatId: chatId, id: { not: customerId } }, select: { id: true } });
        if (!taken) await tx.customer.update({ where: { id: customerId }, data: { baleChatId: chatId } });
      }
    }
    return n;
  });
  return { ok: true, error: null, linked };
}

/* -------------------------------- replying -------------------------------- */

/** An answer we sent into a chat, drawn in the conversation beside what they wrote. */
export interface InboxReply {
  id: string;
  chatId: string;
  body: string;
  status: string;
  lastError: string | null;
  createdAt: Date;
  sentAt: Date | null;
  createdByName: string | null;
}

/** Marks the entity a reply row carries, so the conversation can find it again. */
export const INBOX_REPLY_ENTITY = "inboundChat";

/** The most recent replies for the displayed conversations, in reading order. */
async function repliesForChats(chats: Pick<InboxRow, "channel" | "chatId">[]): Promise<InboxReply[]> {
  const threads = [CHANNELS.BALE, CHANNELS.SMS].flatMap((channel) => {
    const ids = [...new Set(chats.filter((row) => row.channel === channel).map((row) => row.chatId))];
    return ids.length ? [{ channel, entityId: { in: ids } }] : [];
  });
  if (!threads.length) return [];
  const rows = await getDb().message.findMany({
    where: { entityType: INBOX_REPLY_ENTITY, OR: threads },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 500,
    select: { id: true, entityId: true, body: true, status: true, lastError: true, createdAt: true, sentAt: true, createdByName: true },
  });
  return rows.reverse().map((r) => ({
    id: r.id, chatId: r.entityId ?? "", body: r.body, status: r.status, lastError: r.lastError,
    createdAt: r.createdAt, sentAt: r.sentAt, createdByName: r.createdByName,
  }));
}

/**
 * Replies use the same outbox rules as other customer messages. Address SMS to
 * the number that wrote in. Bale replies use the bot and the stored chat ID.
 */
export async function replyToInbox(
  inboundId: string,
  body: string,
  user: AuthUser,
): Promise<{ ok: boolean; error: string | null; messageId: string | null }> {
  const text = String(body ?? "").trim();
  if (!text) return { ok: false, error: "متن پاسخ خالی است.", messageId: null };
  if (text.length > 4096) return { ok: false, error: "متن پاسخ بیش از ۴۰۹۶ نویسه است.", messageId: null };
  const db = getDb();
  const inbound = await db.inboundMessage.findUnique({ where: { id: inboundId } });
  if (!inbound) return { ok: false, error: "پیام یافت نشد.", messageId: null };
  const channel = inbound.channel;
  if (channel !== CHANNELS.BALE && channel !== CHANNELS.SMS) {
    return { ok: false, error: "روش ارسال پاسخ برای این پیام پشتیبانی نمی‌شود.", messageId: null };
  }
  const recipient = channel === CHANNELS.SMS ? normalizeSmsMobile(inbound.phone ?? "") : inbound.chatId;
  if (channel === CHANNELS.SMS && !looksLikeMobile(recipient)) {
    return { ok: false, error: "شماره موبایل فرستنده برای پاسخ پیامکی معتبر نیست.", messageId: null };
  }
  if (channel === CHANNELS.BALE && !(await botConfig())) {
    return { ok: false, error: "توکن ربات بله ثبت نشده است؛ پاسخ از طریق بازو ارسال نمی‌شود.", messageId: null };
  }
  const contacts: Prisma.CustomerWhereInput[] = [];
  if (inbound.customerId) contacts.push({ id: inbound.customerId });
  if (channel === CHANNELS.SMS) contacts.push({ mobileNormalized: recipient.slice(1) });
  if (contacts.length) {
    const optedOut = await db.customer.findFirst({ where: { doNotContact: true, OR: contacts }, select: { id: true } });
    if (optedOut) {
      return { ok: false, error: "این مشتری درخواست کرده است برایش پیام فرستاده نشود.", messageId: null };
    }
  }
  const message = await queueMessage({
    channel,
    baleMode: channel === CHANNELS.BALE ? BALE_MODES.BOT : undefined,
    recipient,
    recipientName: inbound.senderName ?? inbound.senderUsername ?? null,
    body: text,
    customerId: inbound.customerId,
    entityType: INBOX_REPLY_ENTITY,
    entityId: inbound.chatId,
    createdByUserId: user.id,
    createdByName: user.fullName ?? null,
  });
  await afterCommit("inbox reply read", () => db.inboundMessage.updateMany({
    where: { channel, chatId: inbound.chatId, readAt: null, receivedAt: { lte: inbound.receivedAt } },
    data: { readAt: new Date(), readByName: user.fullName ?? null },
  }));
  void processQueue().catch((err) => console.error("[inbox] sending the reply failed:", err));
  return { ok: true, error: null, messageId: message.id };
}
