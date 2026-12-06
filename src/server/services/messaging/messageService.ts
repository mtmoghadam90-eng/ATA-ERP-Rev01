import { Prisma } from "@prisma/client";
import { getDb } from "../../db";
import { AuthUser } from "../../auth";
import { ListQuery, ListResult, buildResult, paginationArgs } from "../../listing";
import { expandDateFields } from "../../dates";
import { getTodayShamsi, isOfficialHoliday, toShamsiStr } from "../../../dateUtils";
import { loadSettings } from "../../settings";
import {
  ALL_CHANNELS, ALL_SMS_CONFIG_FIELDS, ALL_SMS_SECRET_FIELDS, BALE_MODES, baleModeOf,
  CHANNELS, Channel, MAX_SEND_ATTEMPTS, MESSAGE_STATUS, MessageAudience, QuietHours,
  isChannel, RECIPIENT_PROBLEM_LABELS,
  isCustomerFacing, nextSendableTime, quietHoursFor, renderTemplate, resolveRecipient, retryDelayMs,
  MODULE_MESSAGE_VARIABLES, messageVariableRefusal, shouldRetry, templateVariables,
} from "../../../utils/messaging";
import { BaleChatsResult, BaleConfig, baleRecentChats, SendResult, sendThrough } from "./drivers";
import { genderOf, messageAddressee, namePrefixFor } from "../../../utils/honorific";
import { genderFromNotes } from "../../../utils/customerImport";
import { WHATSAPP_PER_PASS, whatsappGapMs } from "../../../utils/whatsapp";
import { TELEGRAM_PER_PASS, telegramGapMs } from "../../../utils/telegram";
import { replannedTime } from "../../../utils/messageReplan";

/**
 * Sending a customer a message: the queue, and everything around it.
 *
 * Manual sends and automated ones go through `queueMessage` alike, so the
 * outbox is one table that answers "what have we sent this customer" — the
 * question people actually ask, and one that two separate paths could never
 * answer between them.
 *
 * Nothing is ever sent inline. A message is written to the queue and a worker
 * picks it up, which is what makes scheduling, quiet hours and retries possible
 * at all: all three are just a `scheduledAt` in the future.
 */

/* ------------------------------- providers ------------------------------- */

/**
 * Which fields of each channel's configuration are secret.
 *
 * They are never returned to a client, and a save that leaves one blank keeps
 * what is stored rather than erasing it — the same rule a password field
 * follows, for the same reason: the form cannot show the user what is there, so
 * an empty box means "unchanged", not "delete it".
 */
const SECRET_FIELDS: Record<Channel, string[]> = {
  /*
   * Every panel's secrets, not the chosen panel's.
   *
   * The stored configuration is one document and it keeps the other panel's
   * credentials, so switching to Kavenegar and back does not mean typing the
   * MeliPayamak password in again — which means both have to stay hidden on
   * the way out whichever one is currently selected.
   */
  SMS: ALL_SMS_SECRET_FIELDS,
  // The bot token and Safir's access key: both stay hidden whichever mode is
  // in use, so switching back is not a retyping (the SMS panels' rule).
  BALE: ["botToken", "safirApiKey"],
  EMAIL: ["password"],
  /*
   * None. WhatsApp has no credential to type: the authorisation *is* the linked
   * device, and its keys live on disk under `whatsapp-session/` where baileys
   * rewrites them on almost every message. An empty list is the honest answer
   * rather than an omission — there is nothing here a form could show or hide.
   */
  WHATSAPP: [],
  /*
   * The `api_hash`, which identifies the *application* registered at
   * my.telegram.org rather than the account — a secret, and one that belongs
   * here for the reason Kavenegar's API key does: a provider row's secrets never
   * leave the server (a masked hint goes out, and a blank box on save means
   * «unchanged»), which is a stronger guarantee than the env file it used to
   * live in and one a person can act on without a shell on a Windows server.
   *
   * The **two-step password is deliberately not here**. It is full control of
   * the account rather than the identity of an application, it is needed only
   * for the seconds of one sign-in, and it is typed into a box on the link panel
   * that keeps it for that one request — so a stored copy would buy nothing and
   * sit in a database for the life of the installation.
   */
  TELEGRAM: ["apiHash"],
};

/** Everything a channel's configuration may hold, secrets included. */
const CONFIG_FIELDS: Record<Channel, string[]> = {
  /*
   * Read from the panel catalogue rather than written out here. It was written
   * out here, and adding a panel then meant remembering to widen two lists in
   * a file the panel is not mentioned in — where a forgotten key is silently
   * dropped on save and the screen looks like it does not remember what was
   * typed into it.
   */
  SMS: ALL_SMS_CONFIG_FIELDS,
  BALE: ["mode", "botToken", "safirBotId", "safirApiKey"],
  EMAIL: [
    "host", "port", "secure", "user", "password",
    "fromAddress", "fromName", "allowSelfSigned",
  ],
  // Nothing to configure; the provider row exists so the channel can be switched
  // on and off like the others, and `active` is not part of `config`.
  WHATSAPP: [],
  /*
   * The pair from my.telegram.org. The id is not secret — it is a number that
   * names the registered application and the screen shows it back, which is what
   * lets somebody check they typed the right one — while the hash is, and is in
   * `SECRET_FIELDS` above.
   */
  TELEGRAM: ["apiId", "apiHash"],
};

const parseConfig = (raw: unknown): Record<string, unknown> => {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
};

/**
 * A secret, as much of it as is safe to show.
 *
 * Enough for somebody to recognise which key is stored without being enough to
 * use it. `null` when nothing is stored, so the screen can tell "not set" from
 * "set, and hidden".
 */
const mask = (value: unknown): string | null => {
  const text = String(value ?? "");
  if (!text) return null;
  return text.length <= 4 ? "••••" : `••••${text.slice(-4)}`;
};

export interface ProviderSummary {
  channel: Channel;
  active: boolean;
  /** Non-secret configuration, as stored. */
  config: Record<string, unknown>;
  /** Secret field name -> a masked hint, or null when nothing is stored. */
  secrets: Record<string, string | null>;
  lastTestAt: Date | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
}

export async function listProviders(): Promise<ProviderSummary[]> {
  const rows = await getDb().messageProvider.findMany();
  const byChannel = new Map(rows.map((r) => [r.channel, r]));

  return (Object.keys(CONFIG_FIELDS) as Channel[]).map((channel) => {
    const row = byChannel.get(channel);
    const stored = parseConfig(row?.config);
    const secretNames = SECRET_FIELDS[channel];

    const config: Record<string, unknown> = {};
    for (const field of CONFIG_FIELDS[channel]) {
      if (!secretNames.includes(field)) config[field] = stored[field] ?? null;
    }

    const secrets: Record<string, string | null> = {};
    for (const field of secretNames) secrets[field] = mask(stored[field]);

    return {
      channel,
      active: row?.active ?? false,
      config,
      secrets,
      lastTestAt: row?.lastTestAt ?? null,
      lastTestOk: row?.lastTestOk ?? null,
      lastTestError: row?.lastTestError ?? null,
    };
  });
}

export interface ProviderInput {
  active?: boolean;
  config?: Record<string, unknown>;
}

export async function saveProvider(channel: Channel, input: ProviderInput): Promise<void> {
  const db = getDb();
  const existing = await db.messageProvider.findUnique({ where: { channel } });
  const stored = parseConfig(existing?.config);

  const incoming = input.config ?? {};
  const merged: Record<string, unknown> = { ...stored };

  for (const field of CONFIG_FIELDS[channel]) {
    if (!(field in incoming)) continue;
    const value = incoming[field];
    // A blank secret means "leave it alone" — see SECRET_FIELDS.
    if (SECRET_FIELDS[channel].includes(field) && (value === "" || value === null || value === undefined)) {
      continue;
    }
    merged[field] = value;
  }

  const data = {
    active: input.active ?? existing?.active ?? false,
    config: JSON.stringify(merged),
  };

  await db.messageProvider.upsert({
    where: { channel },
    create: { channel, ...data },
    update: data,
  });
}

/** The stored configuration, secrets included. Server-side only. */
async function providerConfig(channel: Channel): Promise<{
  active: boolean;
  config: Record<string, unknown>;
} | null> {
  const row = await getDb().messageProvider.findUnique({ where: { channel } });
  if (!row) return null;
  return { active: row.active, config: parseConfig(row.config) };
}

/**
 * Whether a channel is configured **and** switched on.
 *
 * The narrow half of `providerConfig`, exported because the staff notifier has
 * to ask the same question before it queues on WhatsApp — and asking it of the
 * same row the worker reads is what stops «is this channel on» having two
 * answers. It deliberately never returns the config: a caller that only needs
 * the flag has no business holding somebody's API key.
 */
/**
 * Switches a channel off, without creating a row that is not there.
 *
 * `channelIsActive` is what decides whether a staff notification goes out on
 * WhatsApp, and it reads this flag rather than the socket's liveness — one
 * indexed read instead of a round trip to the relay for every task anybody
 * assigns. That is the right trade and it has one consequence: **something has
 * to switch the flag off when the line genuinely goes away**, or the plan goes
 * on choosing WhatsApp, `fallbackToSms` never fires because nothing reported a
 * refusal, and every handover notice fails quietly into the outbox while the
 * board reads perfectly correctly.
 *
 * A conditional `updateMany`: a channel nobody ever configured has no row, and
 * inventing one that says «off» would put a provider on the settings screen that
 * nobody added.
 */
export async function deactivateChannel(channel: Channel): Promise<void> {
  await getDb().messageProvider.updateMany({
    where: { channel, active: true },
    data: { active: false },
  });
}

/**
 * The Telegram api credentials as stored, secrets included. Server-side only.
 *
 * **Narrow and named on purpose.** `providerConfig` above answers with a whole
 * channel's configuration and stays private for the reason `channelIsActive`
 * exists: a caller that needs one fact has no business holding somebody's API
 * key. This is the one exception and it is spelled out as two keys of one
 * channel, so it cannot quietly become a general tap on the provider secrets.
 *
 * The values are returned **as stored** — unparsed, unchecked — because the
 * fold from two raw values to «usable, or why not» is `telegramCredentialsFrom`
 * and the environment goes through the same one. Two readings of «is this pair
 * usable» is how the screen comes to say it is configured while the session
 * refuses to open.
 */
export async function storedTelegramApi(): Promise<{ apiId: unknown; apiHash: unknown }> {
  const provider = await providerConfig(CHANNELS.TELEGRAM);
  return { apiId: provider?.config.apiId, apiHash: provider?.config.apiHash };
}

export async function channelIsActive(channel: Channel): Promise<boolean> {
  const row = await getDb().messageProvider.findUnique({
    where: { channel },
    select: { active: true },
  });
  return row?.active === true;
}

/**
 * Sends one message straight out, and records the outcome against the channel.
 *
 * The settings screen's "try it" button. Deliberately not queued: the person is
 * standing there waiting to be told whether their credentials work, and a
 * result that arrives a minute later through a queue answers a question they
 * have stopped asking.
 */
export async function testProvider(
  channel: Channel,
  recipient: string,
  body: string,
): Promise<{ ok: boolean; error?: string }> {
  const provider = await providerConfig(channel);
  if (!provider) return { ok: false, error: "تنظیمات این روش ارسال هنوز ثبت نشده است." };

  const result = await sendThrough(channel, provider.config, {
    recipient,
    subject: "پیام آزمایشی",
    body,
  });

  await getDb().messageProvider.update({
    where: { channel },
    data: {
      lastTestAt: new Date(),
      lastTestOk: result.ok,
      lastTestError: result.ok ? null : (result.error ?? null),
    },
  });

  return { ok: result.ok, error: result.error };
}

/**
 * The chats a channel's bot has recently heard from.
 *
 * Only Bale has one: its `chat_id` is a number the customer cannot read off
 * their own screen and that we cannot derive from anything we already store, so
 * without this the field on the customer form is unfillable in practice. The
 * other channels address a person by something they already know about
 * themselves, and answer with an empty list.
 */
export async function providerChats(channel: Channel): Promise<BaleChatsResult> {
  if (channel !== CHANNELS.BALE) return { ok: true, chats: [] };

  const provider = await providerConfig(channel);
  if (!provider) return { ok: false, chats: [], error: "تنظیمات بله هنوز ثبت نشده است." };
  // Safir addresses people by their mobile; there is no chat id to look up.
  if (baleModeOf(provider.config) === BALE_MODES.SAFIR) return { ok: true, chats: [] };

  /*
   * The inbox polls the bot with an offset, which consumes the updates this
   * reads — so the chats it has already stored are added, newest first, or
   * the list would empty out a minute after somebody wrote.
   */
  const live = await baleRecentChats(provider.config as BaleConfig);
  const stored = await getDb().inboundMessage.findMany({
    where: { channel: CHANNELS.BALE },
    orderBy: { receivedAt: "desc" },
    take: 200,
    select: { chatId: true, senderName: true, senderUsername: true },
  });
  const seen = new Set(live.chats.map((c) => c.id));
  const chats = [...live.chats];
  for (const row of stored) {
    if (seen.has(row.chatId)) continue;
    seen.add(row.chatId);
    chats.push({ id: row.chatId, name: row.senderName || row.senderUsername || "بدون نام", type: "private" });
  }
  return { ...live, ok: live.ok || chats.length > 0, chats };
}

/* ------------------------------- templates ------------------------------- */

export interface TemplateInput {
  name?: string;
  channel?: string;
  subject?: string | null;
  body?: string;
  active?: boolean;
}

export async function listTemplates(): Promise<unknown[]> {
  return getDb().messageTemplate.findMany({ orderBy: { name: "asc" } });
}

export async function createTemplate(input: TemplateInput) {
  return getDb().messageTemplate.create({
    data: {
      name: String(input.name ?? "").trim() || "بدون نام",
      channel: isChannel(input.channel) ? input.channel : CHANNELS.SMS,
      subject: input.subject?.trim() || null,
      body: String(input.body ?? ""),
      active: input.active ?? true,
    },
  });
}

export async function updateTemplate(id: string, input: TemplateInput) {
  const data: Record<string, unknown> = {};
  if (input.name !== undefined) data.name = String(input.name).trim() || "بدون نام";
  if (input.channel !== undefined && isChannel(input.channel)) data.channel = input.channel;
  if (input.subject !== undefined) data.subject = input.subject?.trim() || null;
  if (input.body !== undefined) data.body = String(input.body);
  if (input.active !== undefined) data.active = !!input.active;

  return getDb().messageTemplate.update({ where: { id }, data });
}

export async function deleteTemplate(id: string): Promise<void> {
  await getDb().messageTemplate.delete({ where: { id } });
}

/* -------------------------------- settings ------------------------------- */

export interface MessagingSettings {
  quietHours: QuietHours;
  /** Colleagues' own window; null = the company's (`quietHoursFor`). */
  staffQuietHours: QuietHours | null;
  /** No message on a Friday or an official holiday. Absent = off. */
  quietDays: boolean;
  /** Write the queue rows but never call a provider. For trying rules out. */
  dryRun: boolean;
  maxAttempts: number;
}

export async function loadMessagingSettings(): Promise<MessagingSettings> {
  const settings = await loadSettings() as { messaging?: Partial<MessagingSettings> } | undefined;
  const stored = settings?.messaging ?? {};
  return {
    quietHours: {
      from: stored.quietHours?.from ?? null,
      to: stored.quietHours?.to ?? null,
    },
    staffQuietHours: stored.staffQuietHours
      ? { from: stored.staffQuietHours.from ?? null, to: stored.staffQuietHours.to ?? null }
      : null,
    quietDays: stored.quietDays === true,
    dryRun: stored.dryRun === true,
    maxAttempts: Number(stored.maxAttempts) > 0 ? Number(stored.maxAttempts) : MAX_SEND_ATTEMPTS,
  };
}

/* --------------------------------- queue --------------------------------- */

export interface QueueMessageInput {
  channel: Channel;
  recipient: string;
  recipientName?: string | null;
  subject?: string | null;
  body: string;
  /** Absent means as soon as the worker next runs. */
  scheduledAt?: Date | null;
  customerId?: string | null;
  projectId?: string | null;
  templateId?: string | null;
  workflowRuleId?: string | null;
  workflowRuleName?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /**
   * The campaign this message belongs to, written **on insert**.
   *
   * Not stamped afterwards, deliberately: the filtered unique index on
   * (campaignId, customerId) is what stops one customer getting two messages
   * from one campaign, and an index can only do that at the moment the row is
   * written. A row created bare and updated a statement later leaves a window
   * in which the worker could send a duplicate the index would then refuse to
   * record.
   */
  campaignId?: string | null;
  createdByUserId?: string | null;
  createdByName?: string | null;
  /**
   * Who this is addressed to — read by one rule, `isCustomerFacing`, which
   * decides both company-wide holds below: the quiet days, and the dry run.
   *
   * Absent means the customer, which is what every caller written before this
   * meant and the safe direction for one that forgets: a message held back is
   * late, while one sent on Ashura — or one reaching a real customer during a
   * dry run — is the thing those switches exist to stop.
   */
  audience?: MessageAudience;
  /**
   * The Bale mode the recipient was resolved under. Absent on a Bale message
   * means «read the current one now», which `queueMessage` does, so every row
   * on that channel carries the mode its address belongs to.
   */
  baleMode?: string | null;
}

/**
 * Puts a message in the outbox. The only way anything gets sent.
 *
 * Quiet hours are applied here rather than in the worker, so the row itself
 * says when it will go out — a message due at 03:00 shows a scheduled time of
 * 08:00 on the screen, instead of sitting there looking overdue while the
 * worker silently skips it.
 */
export async function queueMessage(input: QueueMessageInput) {
  const settings = await loadMessagingSettings();
  const requested = input.scheduledAt ?? new Date();
  /*
   * The hours and the days together — see `nextSendableTime`, which composes
   * them because Thursday at 22:00 under a 21:00–08:00 window lands on Friday
   * at 08:00, and Friday is a day nobody is written to.
   *
   * The predicate reads the process's holiday calendar through the same
   * `isOfficialHoliday` every delivery date and task due date already goes
   * through, so «این جمعه باز هستیم» is answered in one place. Until the
   * calendar has loaded that function falls back to the fixed solar days, which
   * is the safe direction here: a day wrongly thought to be working sends a
   * message, and a day wrongly thought to be a holiday delays one.
   */
  const scheduledAt = nextSendableTime(
    requested,
    quietHoursFor(input.audience, settings.quietHours, settings.staffQuietHours),
    settings.quietDays && isCustomerFacing(input.audience)
      ? (day) => isOfficialHoliday(toShamsiStr(day))
      : null,
  );

  const baleMode = input.channel === CHANNELS.BALE
    ? (input.baleMode ?? baleModeOf((await providerConfig(CHANNELS.BALE))?.config))
    : null;

  return getDb().message.create({
    data: {
      channel: input.channel,
      baleMode,
      recipient: input.recipient,
      recipientName: input.recipientName ?? null,
      subject: input.subject ?? null,
      body: input.body,
      status: MESSAGE_STATUS.QUEUED,
      scheduledAt,
      scheduledAtJalali: toShamsiStr(scheduledAt),
      // What was asked for, so the holds can be applied again if they change.
      requestedAt: requested,
      /*
       * Stamped on the row rather than asked of the settings when it is sent, so
       * the row itself says what will happen to it — exactly as `scheduledAt`
       * does — and flipping the switch afterwards cannot change the answer for a
       * message already queued.
       *
       * `isCustomerFacing` is what exempts a staff notification: a dry run is
       * for trying a rule out without writing to a *customer*, and a handover
       * notice that evaporates because somebody left the switch on is a week of
       * colleagues never being told while the board reads perfectly correctly.
       */
      dryRun: settings.dryRun && isCustomerFacing(input.audience),
      /*
       * Stored beside it and for the same reason: a **retry** has to decide the
       * holds again, and the row is what says which audience it was queued for.
       */
      audience: input.audience ?? "CUSTOMER",
      customerId: input.customerId ?? null,
      projectId: input.projectId ?? null,
      templateId: input.templateId ?? null,
      workflowRuleId: input.workflowRuleId ?? null,
      workflowRuleName: input.workflowRuleName ?? null,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      campaignId: input.campaignId ?? null,
      createdByUserId: input.createdByUserId ?? null,
      createdByName: input.createdByName ?? null,
    },
  });
}

/**
 * Works out who a message about a project should go to, and queues it.
 *
 * The one place that reads the project's preferred contact and channel, so a
 * manual send and an automated one address a customer the same way. Returns the
 * reason rather than throwing when there is nobody to write to: "this customer
 * has opted out" is an answer, not a fault, and the caller decides whether to
 * show it or record it.
 */
export interface AddressedSendInput {
  customerId?: string | null;
  projectId?: string | null;
  /** Overrides the project's preference when set. */
  channel?: Channel | null;
  subject?: string | null;
  body: string;
  scheduledAt?: Date | null;
  templateId?: string | null;
  workflowRuleId?: string | null;
  workflowRuleName?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  campaignId?: string | null;
  createdByUserId?: string | null;
  createdByName?: string | null;
}

const MESSAGE_CONTACT_SELECT = {
  companyName: true, firstName: true, lastName: true, customerType: true, gender: true, notes: true,
  mobile: true, email: true, baleChatId: true, doNotContact: true,
} as const;
type MessageContact = Prisma.CustomerGetPayload<{ select: typeof MESSAGE_CONTACT_SELECT }>;

function contactNameOf(contact: MessageContact): string {
  return `${contact.firstName ?? ""} ${contact.lastName ?? ""}`.trim() || contact.companyName;
}

async function resolveCustomerMessageRecipient(
  contact: MessageContact | null,
  customer: MessageContact | null,
  channelOverride: Channel | null | undefined,
  projectChannel: string | null | undefined,
) {
  const channel = channelOverride ?? (isChannel(projectChannel) ? projectChannel : CHANNELS.SMS);
  const baleMode = channel === CHANNELS.BALE
    ? baleModeOf((await providerConfig(CHANNELS.BALE))?.config)
    : null;
  const baleByPhone = baleMode === BALE_MODES.SAFIR;
  const candidate = (person: MessageContact | null) => person && { ...person, name: contactNameOf(person) };
  return {
    ...resolveRecipient([candidate(contact), candidate(customer)], channel, { baleByPhone }),
    baleMode,
  };
}

export async function queueForCustomer(
  input: AddressedSendInput,
): Promise<{ queued: boolean; reason?: string; suppressed?: boolean; messageId?: string }> {
  const db = getDb();

  const project = input.projectId
    ? await db.project.findUnique({
        where: { id: input.projectId },
        select: {
          id: true, customerId: true, messagingContactId: true, messagingChannel: true,
          suppressAutoMessages: true,
        },
      })
    : null;

  /*
   * A project the rules are told to leave alone.
   *
   * Only the rules: `workflowRuleId` is what marks a message as automated, and
   * a person writing to this customer by hand is making a decision the switch
   * has nothing to say about. The customer's own `doNotContact` is the other
   * thing — it stops everything, everywhere, because it is the customer's
   * choice rather than ours.
   *
   * `suppressed` rather than a plain refusal so the engine can tell "nobody
   * could be reached" from "we were asked not to": the first is worth a notice
   * to whoever owns the module, and the second would be a notice every single
   * time somebody exercised the setting.
   */
  if (input.workflowRuleId && project?.suppressAutoMessages) {
    return {
      queued: false,
      suppressed: true,
      reason: "ارسال پیام خودکار برای این پروژه غیرفعال است.",
    };
  }

  const customerId = input.customerId ?? project?.customerId ?? null;
  if (!customerId) return { queued: false, reason: "مشتری این پیام مشخص نیست." };

  const customer = await db.customer.findUnique({ where: { id: customerId }, select: MESSAGE_CONTACT_SELECT });
  if (!customer) return { queued: false, reason: "مشتری یافت نشد." };

  const contact = project?.messagingContactId
    ? await db.customer.findUnique({ where: { id: project.messagingContactId }, select: MESSAGE_CONTACT_SELECT })
    : null;

  const { recipient, problem, baleMode } = await resolveCustomerMessageRecipient(contact, customer, input.channel, project?.messagingChannel);

  if (!recipient) {
    return { queued: false, reason: problem ? RECIPIENT_PROBLEM_LABELS[problem] : undefined };
  }

  const message = await queueMessage({
    channel: recipient.channel,
    recipient: recipient.address,
    recipientName: recipient.name,
    subject: input.subject ?? null,
    body: input.body,
    scheduledAt: input.scheduledAt ?? null,
    customerId,
    projectId: project?.id ?? input.projectId ?? null,
    templateId: input.templateId ?? null,
    workflowRuleId: input.workflowRuleId ?? null,
    workflowRuleName: input.workflowRuleName ?? null,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    campaignId: input.campaignId ?? null,
    createdByUserId: input.createdByUserId ?? null,
    createdByName: input.createdByName ?? null,
    // The mode the address above was resolved under, not whatever the
    // provider row says when the worker gets to it.
    baleMode,
  });

  return { queued: true, messageId: message.id };
}

/* -------------------------------- sending -------------------------------- */

/**
 * How many messages one pass of the worker will send.
 *
 * A ceiling rather than "everything due": a rule accidentally written against
 * every customer should cost one batch and be noticed, not empty the SMS
 * account before anybody sees the screen.
 */
const BATCH_SIZE = 25;

/**
 * The longest a provider may park a message for.
 *
 * A day, which is the largest `FLOOD_WAIT` anybody here is likely to meet and
 * still a figure somebody would think to look for. The cap exists because the
 * number arrives from outside: a malformed answer of a million seconds would
 * otherwise schedule a message eleven days out, where it reads as lost rather
 * than as waiting.
 */
const MAX_PROVIDER_WAIT_MS = 24 * 60 * 60 * 1000;

let running = false;

/**
 * How many of one channel a single pass may send.
 *
 * A ceiling *within* the batch, and it exists for WhatsApp: the 25 above is
 * right for an SMS panel, which is a paid service that expects exactly this
 * traffic, and wrong for a personal WhatsApp line, where the cost of looking
 * like a broadcaster is the number being blocked rather than a bill. Three a
 * minute is the rule, and it is in `src/utils/whatsapp.ts` beside the reasoning
 * rather than here.
 *
 * Anything over its cap is **left QUEUED**, not failed: it is due, nothing is
 * wrong with it, and the next tick takes it. Marking it failed would fill the
 * outbox with red rows whose only fault was arriving fourth.
 */
export function channelPassLimit(channel: Channel): number {
  if (channel === CHANNELS.WHATSAPP) return WHATSAPP_PER_PASS;
  if (channel === CHANNELS.TELEGRAM) return TELEGRAM_PER_PASS;
  return BATCH_SIZE;
}

/**
 * Whether this channel's sends are deliberately spaced out.
 *
 * Derived from the cap rather than from a list of channel names, which is what
 * keeps the loop's gap and the query's ordering agreeing with the caps
 * themselves: a fifth paced channel added to `channelPassLimit` alone would
 * otherwise be read last (correctly) and then sent as a burst (not).
 */
export const channelIsPaced = (channel: Channel): boolean =>
  channelPassLimit(channel) < BATCH_SIZE;

/**
 * The longest one send may hold the worker.
 *
 * `processQueue` refuses to overlap with itself, so a send that never settles —
 * a local messenger socket that went half-open, a panel that accepts the
 * connection and never answers — would hold the lock for ever and stop every
 * channel, not only its own. Two minutes is past any honest answer (the relay's
 * own send timeout is shorter) and the row is retried like any other failure.
 */
export const SEND_TIMEOUT_MS = 2 * 60 * 1000;

export function withSendTimeout(pending: Promise<SendResult>, ms = SEND_TIMEOUT_MS): Promise<SendResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SendResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, error: "پاسخی از درگاه ارسال نیامد (مهلت تمام شد)." }),
      ms,
    );
  });
  return Promise.race([pending, timeout]).finally(() => clearTimeout(timer));
}

/** Waits, so two WhatsApp messages are not sent in the same breath. */
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Sends everything that is due.
 *
 * Guarded against overlapping with itself, the same way the rate refresh is: a
 * slow provider must not let the next tick start a second pass over rows the
 * first one is still working through, or a message goes twice.
 */
export async function processQueue(now: Date = new Date()): Promise<{ sent: number; failed: number }> {
  if (running) return { sent: 0, failed: 0 };
  running = true;

  const db = getDb();
  let sent = 0;
  let failed = 0;

  try {
    /*
     * **Inside the `try`, so the lock is always released.** This read used to
     * sit between `running = true` and the `try`, where a single failed query —
     * a dropped connection overnight on a SQL Server shared with Report Server
     * is the ordinary case — threw past the `finally`, left `running` true for
     * the life of the process, and every later tick returned at the first line.
     * Nothing logged it and nothing on any screen said so: the outbox simply
     * went on filling with QUEUED rows whose time had come, which is exactly
     * how «پیام بعد از ساعات سکوت ارسال نشد» was reported.
     */
    const settings = await loadMessagingSettings();
    /*
     * Read **per channel**, each with its own limit.
     *
     * One `take: BATCH_SIZE` over every channel at once starved the others, and
     * badly: a campaign of two hundred WhatsApp messages fills the oldest 25 due
     * rows, three go out, twenty-two are left queued — and the next tick reads
     * the *same* twenty-five. An SMS queued a minute later therefore waited
     * behind a WhatsApp queue that drains at three a minute, which for that
     * campaign is over an hour. The messages that suffer most are exactly the
     * ones that matter: a handover notice to a colleague at a customer's site,
     * an invoice text, a staff notification that fell back to SMS.
     *
     * So the cap becomes a property of the *query* as well as of the loop. Four
     * small indexed reads a minute is nothing, and it was rejected once on the
     * reasoning that it «would still let a burst through on the one that
     * matters» — which is not so: a `take` of three cannot burst. The counter
     * below stays because it is where the rule is *stated*, and because the gap
     * needs to know how many have already gone.
     *
     * **The paced channel is read last**, derived from its own limit rather than
     * named: its gaps are deliberate seconds of waiting, and a channel that has
     * none must not sit behind them.
     */
    const byPace = [...ALL_CHANNELS].sort(
      (a, b) => channelPassLimit(b) - channelPassLimit(a),
    );
    const perChannel = await Promise.all(byPace.map((channel) => db.message.findMany({
      where: { status: MESSAGE_STATUS.QUEUED, scheduledAt: { lte: now }, channel },
      orderBy: { scheduledAt: "asc" },
      take: channelPassLimit(channel),
    })));
    const due = perChannel.flat();

    // The provider configurations, read once for the batch rather than per row.
    const configs = new Map<string, { active: boolean; config: Record<string, unknown> } | null>();

    /*
     * How many of each channel have gone this pass, against `channelPassLimit`.
     * Counted here rather than asked of SQL because the cap is per channel and
     * the query is one ordered read: narrowing it per channel would be four
     * queries and would still let a burst through on the one that matters.
     */
    const donePerChannel = new Map<string, number>();

    for (const message of due) {
      const channel = message.channel as Channel;
      const alreadySent = donePerChannel.get(channel) ?? 0;
      // Over this channel's cap: leave it queued and let the next tick have it.
      if (alreadySent >= channelPassLimit(channel)) continue;

      if (!configs.has(channel)) configs.set(channel, await providerConfig(channel));
      const provider = configs.get(channel) ?? null;

      const attempts = message.attempts + 1;

      /*
       * A dry run never reaches a provider, so it must not require one either.
       *
       * The check below used to come first, which meant somebody turning dry
       * run on to try a rule out before a panel had been bought got «این روش
       * ارسال غیرفعال است» — a complaint about the one thing the switch exists
       * to avoid needing.
       */
      if (message.dryRun) {
        await db.message.update({
          where: { id: message.id },
          data: {
            status: MESSAGE_STATUS.SENT,
            attempts,
            sentAt: now,
            sentAtJalali: toShamsiStr(now),
            providerMessageId: "DRY-RUN",
            lastError: null,
          },
        });
        sent++;
        continue;
      }

      /*
       * A channel that is switched off is a decision, not a failure to retry.
       *
       * Retrying it for three days would fill the outbox with red rows that say
       * nothing except that somebody turned the channel off on purpose.
       */
      if (!provider || !provider.active) {
        await db.message.update({
          where: { id: message.id },
          data: {
            status: MESSAGE_STATUS.FAILED,
            attempts,
            lastError: "این روش ارسال غیرفعال است یا تنظیماتش ثبت نشده.",
          },
        });
        failed++;
        continue;
      }

      /*
       * A real send, and only here is it counted against the cap.
       *
       * The cap protects the line, so the two things that never reach it must
       * not consume it: a dry run touches no number, and a switched-off channel
       * fails without a request. Counted at the top instead, a pass of three dry
       * runs would hold three genuine messages back until the next tick — and
       * would make the worker sit through two four-to-ten second gaps for sends
       * that are not happening.
       *
       * The gap itself is jittered, from the pure rule, because a fixed interval
       * is a signature of its own; and it is taken *before* the send rather than
       * after, so a pass that ends on its cap does not hold the worker for a
       * delay nobody is waiting on. Three messages at 4–10s each stays well
       * inside the one-minute tick, and `processQueue` refuses to overlap with
       * itself in any case.
       */
      donePerChannel.set(channel, alreadySent + 1);
      if (channelIsPaced(channel) && alreadySent > 0) {
        await wait(channel === CHANNELS.TELEGRAM
          ? telegramGapMs(Math.random())
          : whatsappGapMs(Math.random()));
      }

      /*
       * A Bale row is delivered under the mode its address was resolved in.
       * Switching modes keeps the other mode's credentials, so this still has
       * what it needs; reading the current mode instead would send a Safir
       * mobile to the bot as a chat id, or a chat id to Safir as a number.
       */
      const config = channel === CHANNELS.BALE && message.baleMode
        ? { ...(provider.config as Record<string, unknown>), mode: message.baleMode }
        : provider.config;
      const result = await withSendTimeout(sendThrough(channel, config, {
        recipient: message.recipient,
        subject: message.subject,
        body: message.body,
        // The same on every attempt, so a provider that deduplicates (Safir)
        // sends a retried message once.
        requestId: message.id,
      }));

      if (result.ok) {
        await db.message.update({
          where: { id: message.id },
          data: {
            status: MESSAGE_STATUS.SENT,
            attempts,
            sentAt: now,
            sentAtJalali: toShamsiStr(now),
            providerMessageId: result.providerMessageId ?? null,
            lastError: null,
          },
        });
        sent++;
        continue;
      }

      /*
       * Still has attempts left: back off and leave it queued — through the
       * **same** quiet-time rule the first attempt went through.
       *
       * The backoff alone walked straight past both holds: a send attempted at
       * 20:55 on a working Thursday fails, and `now + 5 minutes` is 21:00 inside
       * the quiet hours, or past midnight into a Friday nobody is written to. The
       * message then went out at exactly the hour the window exists to prevent,
       * on a day the switch exists to prevent — so the two switches held for a
       * first attempt and not for a second, which is the half of a rule that
       * makes the whole of it untrue.
       *
       * The row's own `dryRun` says which audience it is (the flag was stamped
       * at insert precisely so the row answers for itself), and a staff notice
       * is exempt from the days exactly as it was when it was queued.
       */
      /*
       * **The provider named a time, so the row waits rather than failing.**
       *
       * Telegram answers a rate limit with the seconds it wants — `FLOOD_WAIT`,
       * and it is routinely minutes and occasionally a day. Taken as an ordinary
       * failure, the backoff spends all three attempts inside the first two
       * minutes of it and marks a message FAILED that nothing is wrong with; the
       * next message then does the same, and each attempt makes the restriction
       * on the account worse. So the attempt is **not counted**, the row stays
       * QUEUED, and `scheduledAt` moves to when the provider said it would
       * listen again.
       *
       * It still goes through `nextSendableTime`, because a wait that ends at
       * 02:00 must no more wake somebody than a first attempt would — the quiet
       * hours and the quiet days are properties of the message, not of the
       * attempt number.
       *
       * Bounded, because the value comes from a provider: a malformed or absurd
       * answer must not park a message past the point anybody would look for it.
       */
      const askedToWait = Number(result.retryAfterMs);
      if (Number.isFinite(askedToWait) && askedToWait > 0) {
        const waitMs = Math.min(askedToWait, MAX_PROVIDER_WAIT_MS);
        const asked = new Date(now.getTime() + waitMs);
        const waitUntil = nextSendableTime(
          asked,
          quietHoursFor(messageAudience(message.audience), settings.quietHours, settings.staffQuietHours),
          settings.quietDays && isCustomerFacing(messageAudience(message.audience))
            ? (day) => isOfficialHoliday(toShamsiStr(day))
            : null,
        );
        await db.message.update({
          where: { id: message.id },
          data: {
            lastError: result.error ?? null,
            scheduledAt: waitUntil,
            scheduledAtJalali: toShamsiStr(waitUntil),
            requestedAt: asked,
          },
        });
        continue;
      }

      if (shouldRetry(attempts, settings.maxAttempts)) {
        const backoff = new Date(now.getTime() + retryDelayMs(attempts));
        const retryAt = nextSendableTime(
          backoff,
          quietHoursFor(messageAudience(message.audience), settings.quietHours, settings.staffQuietHours),
          settings.quietDays && isCustomerFacing(messageAudience(message.audience))
            ? (day) => isOfficialHoliday(toShamsiStr(day))
            : null,
        );
        await db.message.update({
          where: { id: message.id },
          data: {
            attempts,
            lastError: result.error ?? null,
            scheduledAt: retryAt,
            scheduledAtJalali: toShamsiStr(retryAt),
            requestedAt: backoff,
          },
        });
        continue;
      }

      await db.message.update({
        where: { id: message.id },
        data: { status: MESSAGE_STATUS.FAILED, attempts, lastError: result.error ?? null },
      });
      failed++;
    }
  } finally {
    running = false;
  }

  return { sent, failed };
}

/**
 * The audience a stored row was queued for.
 *
 * A value this build does not know answers `CUSTOMER`, which is the same safe
 * direction the column's own default takes: an unrecognised row is held back on
 * a quiet day rather than sent on one.
 */
function messageAudience(stored: string | null | undefined): MessageAudience {
  return stored === "STAFF" ? "STAFF" : "CUSTOMER";
}

/**
 * Re-derives every queued row's time under the quiet-time rules now in force —
 * see `src/utils/messageReplan.ts` for why the stored time cannot simply stand.
 * Called after a settings save and once at startup; it moves only rows whose
 * answer changed, writes nothing for a row it cannot derive, and is bounded,
 * since a settings save must not turn into a scan of a large outbox.
 */
export const REPLAN_LIMIT = 2000;

export async function replanQueuedMessages(): Promise<number> {
  const db = getDb();
  const settings = await loadMessagingSettings();
  const rows = await db.message.findMany({
    where: { status: MESSAGE_STATUS.QUEUED },
    select: { id: true, requestedAt: true, createdAt: true, scheduledAt: true, audience: true, attempts: true },
    orderBy: { scheduledAt: "asc" },
    take: REPLAN_LIMIT,
  });
  let moved = 0;
  for (const row of rows) {
    const audience = messageAudience(row.audience);
    const next = replannedTime(
      { ...row, audience },
      quietHoursFor(audience, settings.quietHours, settings.staffQuietHours),
      settings.quietDays && isCustomerFacing(audience)
        ? (day) => isOfficialHoliday(toShamsiStr(day))
        : null,
    );
    if (!next) continue;
    // Conditional, so a row the worker sent in the meantime is left alone.
    const result = await db.message.updateMany({
      where: { id: row.id, status: MESSAGE_STATUS.QUEUED },
      data: { scheduledAt: next, scheduledAtJalali: toShamsiStr(next) },
    });
    moved += result.count;
  }
  return moved;
}

/* --------------------------------- reads --------------------------------- */

export const MESSAGE_SORTABLE = ["createdAt", "scheduledAt", "sentAt", "status", "channel"];
export const MESSAGE_FILTERABLE = ["status", "channel", "customerId", "projectId"];

export async function listMessages(
  q: ListQuery,
  extra: { status?: unknown; channel?: unknown; customerId?: unknown; projectId?: unknown } = {},
): Promise<ListResult<Record<string, unknown>>> {
  const db = getDb();
  const and: Record<string, unknown>[] = [];

  const text = (v: unknown) => (typeof v === "string" && v.trim() && v !== "all" ? v.trim() : undefined);
  const status = text(extra.status);
  const channel = text(extra.channel);
  const customerId = text(extra.customerId);
  const projectId = text(extra.projectId);

  if (status) and.push({ status });
  if (channel) and.push({ channel });
  if (customerId) and.push({ customerId });
  if (projectId) and.push({ projectId });
  if (q.search) {
    and.push({
      OR: [
        { recipient: { contains: q.search } },
        { recipientName: { contains: q.search } },
        { body: { contains: q.search } },
      ],
    });
  }

  const where = and.length > 0 ? { AND: and } : {};
  const orderBy = q.sort ? { [q.sort]: q.order } : { createdAt: "desc" as const };

  const [rows, total] = await Promise.all([
    db.message.findMany({
      where,
      orderBy,
      ...paginationArgs(q),
      include: {
        customer: { select: { id: true, companyName: true } },
        project: { select: { id: true, code: true, name: true } },
      },
    }),
    db.message.count({ where }),
  ]);

  return buildResult(rows as unknown as Record<string, unknown>[], total, q);
}

/** Stops a message that has not gone yet. A sent one cannot be unsent. */
export async function cancelMessage(id: string): Promise<boolean> {
  const result = await getDb().message.updateMany({
    where: { id, status: MESSAGE_STATUS.QUEUED },
    data: { status: MESSAGE_STATUS.CANCELLED },
  });
  return result.count > 0;
}

/** Puts a failed message back in the queue, with its attempts reset. */
export async function retryMessage(id: string): Promise<boolean> {
  const now = new Date();
  const result = await getDb().message.updateMany({
    where: { id, status: MESSAGE_STATUS.FAILED },
    data: {
      status: MESSAGE_STATUS.QUEUED,
      attempts: 0,
      lastError: null,
      scheduledAt: now,
      scheduledAtJalali: toShamsiStr(now),
      requestedAt: now,
    },
  });
  return result.count > 0;
}

/* ------------------------------ manual send ------------------------------ */

export interface ManualSendInput {
  customerId?: string | null;
  projectId?: string | null;
  /**
   * The quotation the message is about, so `{proformaNumber}` resolves.
   *
   * Optional and never inferred — n8n drives this endpoint and can name one;
   * a message about no particular document simply does not.
   */
  proformaId?: string | null;
  channel?: string | null;
  templateId?: string | null;
  subject?: string | null;
  body?: string | null;
  /** Jalali date and "HH:MM", both optional — absent means now. */
  scheduledDate?: string | null;
  scheduledTime?: string | null;
}

/**
 * A person sending a message from the screen.
 *
 * The template is rendered here rather than in the browser so that what is
 * stored is what was sent: a body assembled client-side could be edited on the
 * way through, and the outbox would then be a record of something else.
 */
export async function sendManual(
  input: ManualSendInput,
  user: AuthUser,
): Promise<{ queued: boolean; reason?: string; messageId?: string }> {
  const db = getDb();

  const template = input.templateId
    ? await db.messageTemplate.findUnique({ where: { id: input.templateId } })
    : null;

  const channel = isChannel(input.channel)
    ? input.channel
    : (template && isChannel(template.channel) ? template.channel : null);

  const bodyTemplate = input.body || template?.body || "";
  const subjectTemplate = input.subject || template?.subject || "";
  const texts = [bodyTemplate, subjectTemplate];
  const variables = await messageVariables(input.customerId, input.projectId, input.proformaId, texts, { channel });
  const refusal = messageVariableRefusal(texts, variables);
  if (refusal) return { queued: false, reason: refusal };

  const body = renderTemplate(bodyTemplate, variables).trim();
  if (!body) return { queued: false, reason: "متن پیام خالی است." };

  const subject = renderTemplate(subjectTemplate, variables) || null;

  return queueForCustomer({
    customerId: input.customerId ?? null,
    projectId: input.projectId ?? null,
    channel,
    subject,
    body,
    scheduledAt: parseSchedule(input.scheduledDate, input.scheduledTime),
    templateId: template?.id ?? null,
    createdByUserId: user.id,
    createdByName: user.fullName ?? null,
  });
}

/**
 * A Jalali date and a time, as a moment.
 *
 * Null for anything missing or unparseable, which the queue reads as "now" —
 * refusing a send because a date box was left blank would be worse than sending
 * it immediately, which is what an empty schedule plainly means.
 */
export function parseSchedule(
  jalaliDate: string | null | undefined,
  time: string | null | undefined,
): Date | null {
  if (!jalaliDate) return null;

  const expanded = expandDateFields({ at: jalaliDate }, ["at"]) as { at?: Date | null };
  const day = expanded.at;
  if (!day) return null;

  const match = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? "").trim());
  const hours = match ? Number(match[1]) : 9;
  const minutes = match ? Number(match[2]) : 0;

  // `expandDateFields` builds the day at UTC midnight; the time is local, so it
  // is applied with local setters — which is what a person typing 09:00 means.
  const when = new Date(day);
  when.setHours(hours, minutes, 0, 0);
  return when;
}

/**
 * The values a template can use, for one customer and project.
 *
 * Deliberately the same names the workflow engine already puts in its payload,
 * so a template written for a manual send works unchanged inside a rule.
 */
export async function messageVariables(
  customerId?: string | null,
  projectId?: string | null,
  proformaId?: string | null,
  templates?: readonly (string | null | undefined)[],
  { db = getDb(), readSettings = loadSettings, channel }: {
    db?: ReturnType<typeof getDb>;
    readSettings?: typeof loadSettings;
    channel?: Channel | null;
  } = {},
): Promise<Record<string, unknown>> {
  const values: Record<string, unknown> = {};
  const used = templates ? new Set(templates.flatMap(templateVariables)) : null;
  const needs = (key: string) => !used || used.has(key);

  const settings = await readSettings() as {
    companyInfo?: { name?: string; phone?: string };
    proformaTemplates?: { phone?: string }[];
    moduleResponsibles?: Record<string, string>;
  } | undefined;
  values.companyName = settings?.companyInfo?.name ?? "";
  values.today = getTodayShamsi();
  values.companyPhone = settings?.companyInfo?.phone?.trim() || settings?.proformaTemplates?.[0]?.phone?.trim();

  /*
   * Whoever the message is actually addressed to, which is not always the
   * customer: a project may name a contact, and `queueForCustomer` sends to
   * them. The text has to agree with the envelope — «جناب آقای مهندس رضایی»
   * arriving on somebody else's phone is worse than no honorific at all.
   */
  let contact: MessageContact | null = null;
  let projectChannel: string | null = null;

  if (projectId) {
    const project = await db.project.findUnique({
      where: { id: projectId },
      select: {
        code: true, name: true, status: true, customerId: true,
        messagingContactId: true, messagingChannel: true, salesExpert: true, customerInquiryNumber: true,
        customer: { select: { companyName: true } },
      },
    });
    if (project) {
      values.projectCode = project.code;
      values.projectName = project.name;
      values.projectStatus = project.status;
      values.projectExpertName = project.salesExpert?.trim();
      values.projectTrackingNumber = project.customerInquiryNumber?.trim();
      values.customerName = project.customer?.companyName ?? "";
      projectChannel = project.messagingChannel;
      if (!customerId) customerId = project.customerId;

      if (project.messagingContactId) {
        contact = await db.customer.findUnique({
          where: { id: project.messagingContactId },
          select: MESSAGE_CONTACT_SELECT,
        });
      }
    }
  }

  const customer = customerId
    ? await db.customer.findUnique({
      where: { id: customerId },
      select: MESSAGE_CONTACT_SELECT,
    }) : null;
  if (customer) values.customerName = customer.companyName || contactNameOf(customer);

  /*
   * The quotation this message is about, and **only** when one is named.
   *
   * Deliberately not read off the project: a job here carries several live
   * proformas at once and several revisions of each, so «the project's
   * proforma» does not exist as a thing — taking the newest would print one
   * document's number in a message about another, to a customer. A context with
   * no proforma therefore leaves the key **absent**, and `renderTemplate` prints
   * `{proformaNumber}` as written, which is the same answer `projectCode`
   * already gives a message with no project: an obviously broken template
   * rather than a plausible wrong number.
   */
  if (proformaId) {
    const proforma = await db.proforma.findUnique({
      where: { id: proformaId },
      select: { proformaNumber: true },
    });
    if (proforma) values.proformaNumber = proforma.proformaNumber;
  }

  // For incomplete contact details a preview can still display the intended
  // name. When both records exist, use the chosen channel to select the person.
  const addressee = contact && customer
    ? (await resolveCustomerMessageRecipient(contact, customer, channel, projectChannel)).candidate ?? contact
    : contact ?? customer;
  if (addressee) {
    const isCompany = addressee.customerType === "حقوقی";
    const gender = isCompany ? null
      : genderOf(addressee.gender) ? addressee.gender : genderFromNotes(addressee.notes);
    values.contactName = contactNameOf(addressee);
    values.contactFirstName = addressee.firstName?.trim();
    values.namePrefix = namePrefixFor(gender);
    values.addressee = isCompany ? addressee.companyName : messageAddressee(gender, addressee);
  }

  const extensionNames = new Map<string, string>();
  if (needs("projectExpertExtension") && typeof values.projectExpertName === "string" && values.projectExpertName) {
    extensionNames.set("projectExpertExtension", values.projectExpertName);
  }
  for (const { module, name, extension } of MODULE_MESSAGE_VARIABLES) {
    const needName = needs(name.key);
    const needExtension = needs(extension.key);
    if (!needName && !needExtension) continue;
    const configured = settings?.moduleResponsibles?.[module.id];
    const responsible = typeof configured === "string" ? configured.trim() : "";
    if (!responsible) continue;
    if (needName) values[name.key] = responsible;
    if (needExtension) extensionNames.set(extension.key, responsible);
  }
  if (extensionNames.size > 0) {
    const users = await db.user.findMany({
      where: { fullName: { in: [...new Set(extensionNames.values())] }, isActive: true },
      select: { fullName: true, phoneExtension: true },
    });
    for (const [key, name] of extensionNames) {
      const matches = users.filter((user) => user.fullName === name);
      // A text assignment can match two accounts. Do not send either extension.
      const phoneExtension = matches.length === 1 ? matches[0].phoneExtension : null;
      if (key === "projectExpertExtension") values.projectExpertExtension = phoneExtension;
      else values[key] = phoneExtension;
    }
  }

  return values;
}

/* --------------------------------- stats --------------------------------- */

/** Counts for the module header. One grouped query, not four. */
export async function messageSummary(): Promise<Record<string, number>> {
  const groups = await getDb().message.groupBy({
    by: ["status"],
    _count: { _all: true },
  });

  const out: Record<string, number> = { QUEUED: 0, SENT: 0, FAILED: 0, CANCELLED: 0 };
  for (const group of groups) out[group.status] = group._count._all;
  return out;
}

export type { Prisma };
