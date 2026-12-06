import express from "express";
import { parseListQuery } from "../listing";
import { RouteDeps, sendError } from "./types";
import { hasPermission } from "../auth";
import { CHANNELS, isChannel } from "../../utils/messaging";
import { whatsappFailureKind } from "../../utils/whatsapp";
import { telegramFailureKind } from "../../utils/telegram";
import {
  MESSAGE_FILTERABLE, MESSAGE_SORTABLE, ManualSendInput, TemplateInput,
  cancelMessage, createTemplate, deactivateChannel, deleteTemplate, listMessages,
  listProviders,
  listTemplates, messageSummary, messageVariables, processQueue, providerChats,
  retryMessage, saveProvider, sendManual, testProvider, updateTemplate,
} from "../services/messaging/messageService";
import {
  INBOX_SORTABLE, inboxPollReport, linkInboxChat, listInbox, markInboxRead, pollInbox, replyToInbox, unreadInboxCount,
} from "../services/messaging/inboxService";

/**
 * Messaging REST API.
 *
 * Two permission levels, and the split matters. Reading the outbox and sending
 * a message is ordinary work for whoever deals with customers, so it sits
 * behind the module's own key. Provider credentials are administration and sit
 * behind `settings` — the same flag that guards every other system-wide switch.
 *
 * **A provider's secrets never leave the server.** The list endpoint answers
 * with a masked hint, and a save that omits a secret keeps the stored one, so
 * there is no request and no response that could carry an API key to a browser.
 */

const KEY = "erp_messaging";

/**
 * A pairing code as a data URI, or null.
 *
 * `qrcode` is loaded at call time for the same reason `pdf-parse` is: it is
 * needed by one endpoint that one screen calls, and paying for its import on
 * every server start to draw a code somebody scans once is the wrong trade.
 */
async function qrDataUrl(text: string): Promise<string | null> {
  try {
    const qrcode = await import("qrcode");
    const toDataURL = (qrcode as unknown as { default?: unknown; toDataURL?: unknown });
    const fn = (toDataURL.toDataURL ?? (toDataURL.default as { toDataURL?: unknown })?.toDataURL) as
      ((t: string, o?: unknown) => Promise<string>) | undefined;
    if (!fn) return null;
    return await fn(text, { margin: 1, width: 320 });
  } catch {
    return null;
  }
}

const TEMPLATE_WRITABLE: (keyof TemplateInput)[] = [
  "name", "channel", "subject", "body", "active",
];

const SEND_WRITABLE: (keyof ManualSendInput)[] = [
  "customerId", "projectId", "proformaId", "channel", "templateId",
  "subject", "body", "scheduledDate", "scheduledTime",
];

function pick<T>(body: unknown, allowed: (keyof T)[]): T {
  const src = (body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of allowed) {
    if ((key as string) in src) out[key as string] = src[key as string];
  }
  return out as T;
}

export function registerMessagingRoutes(app: express.Express, deps: RouteDeps): void {
  /* ------------------------------ providers ----------------------------- */

  /** Administration, so `settings` rather than the module's own key. */
  const requireSettings = async (req: express.Request, res: express.Response) => {
    const user = await deps.requireAuth(req, res);
    if (!user) return null;
    if (!hasPermission(user, "settings")) {
      res.status(403).json({ success: false, error: "شما اجازه دسترسی به این بخش را ندارید." });
      return null;
    }
    return user;
  };

  app.get("/api/messaging/providers", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      res.json({ success: true, providers: await listProviders() });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/providers");
    }
  });

  app.put("/api/messaging/providers/:channel", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const channel = req.params.channel;
      if (!isChannel(channel)) {
        res.status(400).json({ success: false, error: "روش ارسال نامعتبر است." });
        return;
      }
      const body = (req.body ?? {}) as { active?: unknown; config?: unknown };
      await saveProvider(channel, {
        active: body.active === undefined ? undefined : !!body.active,
        config: body.config && typeof body.config === "object"
          ? body.config as Record<string, unknown>
          : undefined,
      });
      res.json({ success: true, providers: await listProviders() });
    } catch (err) {
      sendError(res, err, "PUT /api/messaging/providers/:channel");
    }
  });

  /**
   * Sends one message straight out to prove the credentials work.
   *
   * Not queued: the person is waiting to be told whether it works, and an
   * answer that arrives through the queue a minute later is no answer at all.
   */
  app.post("/api/messaging/providers/:channel/test", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const channel = req.params.channel;
      if (!isChannel(channel)) {
        res.status(400).json({ success: false, error: "روش ارسال نامعتبر است." });
        return;
      }
      const body = (req.body ?? {}) as { recipient?: unknown; body?: unknown };
      const recipient = String(body.recipient ?? "").trim();
      if (!recipient) {
        res.status(400).json({ success: false, error: "گیرنده پیام آزمایشی را وارد کنید." });
        return;
      }
      const result = await testProvider(
        channel,
        recipient,
        String(body.body ?? "").trim() || "پیام آزمایشی از سامانه ابزار تامین آرشیا.",
      );
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/providers/:channel/test");
    }
  });

  /**
   * The chats the bot has recently heard from, so their numeric ids can be
   * copied onto a customer.
   *
   * Bale addresses a person by a number they cannot read off their own screen
   * and that nothing here can derive, so without this the customer's Bale field
   * is unfillable in practice. Administration, hence `settings`: it reads
   * through the bot's credentials.
   */
  app.get("/api/messaging/providers/:channel/chats", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const channel = req.params.channel;
      if (!isChannel(channel)) {
        res.status(400).json({ success: false, error: "روش ارسال نامعتبر است." });
        return;
      }
      res.json({ success: true, ...(await providerChats(channel)) });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/providers/:channel/chats");
    }
  });

  /* ------------------------------- WhatsApp ------------------------------ */

  /*
   * Linking the company's own line is administration, so all three sit behind
   * `settings` — the same flag that guards the other providers' credentials, and
   * for a stronger reason: pressing «اتصال» repeatedly is itself traffic
   * WhatsApp counts against the number, and pressing «قطع اتصال» stops every
   * automated message the company sends on that channel.
   */

  /**
   * Where the link stands, and the code to scan while it is waiting for one.
   *
   * The panel polls this, so it **never opens a socket**: a status endpoint that
   * connects as a side effect would raise a pairing code every few seconds for
   * anybody who happened to leave the screen open. Connecting is the button's
   * job, below.
   */
  app.get("/api/messaging/whatsapp/status", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const { whatsappStatus, whatsappUsesRelay } = await import(
        "../services/messaging/whatsappTransport"
      );
      const report = await whatsappStatus();
      res.json({
        success: true,
        ...report,
        /*
         * Whether the socket is held here or on a relay, and **never the
         * relay's address** — the browser has no use for it, while somebody
         * debugging a silent channel does need to know which machine holds the
         * line, or they look for the fault on the wrong one.
         */
        relay: whatsappUsesRelay(),
        /*
         * Which half a failure belongs to. The panel drew «قطع شده» for a
         * filtered route, a removed device and a half-written configuration
         * alike, and those three need three different people.
         */
        failureKind: report.lastError ? whatsappFailureKind(report.lastError) : null,
        /*
         * The code as an image, drawn here rather than in the browser.
         *
         * A QR library in the client bundle would be carried by every page load
         * for a panel somebody opens once when they set this up; the data URI is
         * a couple of kilobytes on a request only that screen makes, and only
         * while a code is actually waiting. A failure to draw it is not a
         * failure of the status: the state and its advice still answer, which is
         * most of what the panel says.
         */
        qrImage: report.qr ? await qrDataUrl(report.qr) : null,
      });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/whatsapp/status");
    }
  });

  /** Opens the link, raising a pairing code when no device is linked yet. */
  app.post("/api/messaging/whatsapp/link", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const { whatsappLink } = await import("../services/messaging/whatsappTransport");
      res.json({ success: true, ...(await whatsappLink()) });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/whatsapp/link");
    }
  });

  /**
   * Removes the device from the account and forgets its credentials — **and
   * switches the channel off with it**, which is the half that was missing.
   *
   * `channelIsActive` reads the provider row's own `active` flag rather than the
   * socket's liveness, deliberately: asking the socket would be a round trip to
   * the relay for every task anybody assigns. That trade has one consequence —
   * something must switch the flag off when the line genuinely goes away — and
   * nothing did. So after an unlink the staff plan went on choosing WhatsApp,
   * `fallbackToSms` never fired because nothing had refused, and every handover
   * notice failed quietly into the outbox while the board read perfectly
   * correctly. A channel with no device is a channel that cannot send.
   *
   * Only when the unlink really happened: a relay that could not be reached has
   * said nothing about the device, and switching the channel off on the strength
   * of a network fault would silence a line that is still linked.
   */
  app.post("/api/messaging/whatsapp/unlink", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const { whatsappUnlink } = await import("../services/messaging/whatsappTransport");
      const report = await whatsappUnlink();
      if (report.unlinked) await deactivateChannel(CHANNELS.WHATSAPP);
      res.json({ success: true, ...report });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/whatsapp/unlink");
    }
  });

  /* ------------------------------ telegram ------------------------------- */

  /**
   * The Telegram session's three doors, behind **`settings`** exactly as
   * WhatsApp's are — and for a stronger reason here, since the api credentials
   * this channel runs on are environment secrets and «خروج از حساب» stops every
   * automated message on it.
   *
   * `GET …/status` is **polled and opens nothing**: a status that signed in as a
   * side effect would raise a fresh login code every few seconds for anybody who
   * left the screen open, which is itself traffic counted against the account.
   */
  app.get("/api/messaging/telegram/status", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const { telegramStatus, telegramUsesRelay } = await import(
        "../services/messaging/telegramTransport"
      );
      const report = await telegramStatus();
      /*
       * Whether the credentials are configured at all, asked of the **local**
       * module, and the distinction is the point: a relay deployment runs the
       * session on the far side, so this server having no api credentials is not
       * a fault — while for a local one it is the whole reason nothing happens.
       * Reported as «پیکربندی نشده» rather than as «قطع شده», which are two
       * different problems for two different people.
       */
      const relayed = telegramUsesRelay();
      let configProblem: string | null = null;
      if (!relayed) {
        const { telegramApiProblem } = await import("../services/messaging/telegramClient");
        configProblem = await telegramApiProblem();
      }
      res.json({
        success: true,
        ...report,
        relay: relayed,
        configProblem,
        failureKind: report.lastError ? telegramFailureKind(report.lastError) : null,
        /*
         * The code as an image, drawn here rather than in the browser — the
         * WhatsApp panel's rule: a QR library in the client bundle would be
         * carried by every page load for a panel somebody opens once.
         */
        qrImage: report.qr ? await qrDataUrl(report.qr) : null,
      });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/telegram/status");
    }
  });

  /**
   * Opens the session, raising a login code when no account is signed in.
   *
   * The optional `password` is the account's two-step secret, and it is
   * **handed straight down and stored nowhere** — not in the provider row, not
   * in `settings`, not in the audit log. It is needed for the seconds between
   * the phone scanning the code and Telegram accepting the sign-in, which is
   * exactly as long as this request lives, so a box on the panel is the right
   * home for it and a stored field would be a copy of full account control
   * sitting in a database for the rest of the installation's life.
   */
  app.post("/api/messaging/telegram/link", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const { telegramLink } = await import("../services/messaging/telegramTransport");
      const password = String((req.body ?? {}).password ?? "");
      res.json({ success: true, ...(await telegramLink(password || undefined)) });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/telegram/link");
    }
  });

  /**
   * Signs the account out — **and switches the channel off with it**, which is
   * the half the WhatsApp unlink was corrected for: `channelIsActive` reads the
   * provider row's own flag rather than the session's liveness, so without this
   * the staff plan goes on choosing Telegram, the fallback never fires because
   * nothing refused, and every handover notice fails quietly into the outbox
   * while the board reads perfectly correctly.
   *
   * Only when the sign-out really happened: a relay that could not be reached
   * has said nothing about the session.
   */
  app.post("/api/messaging/telegram/unlink", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const { telegramUnlink } = await import("../services/messaging/telegramTransport");
      const report = await telegramUnlink();
      if (report.unlinked) await deactivateChannel(CHANNELS.TELEGRAM);
      res.json({ success: true, ...report });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/telegram/unlink");
    }
  });

  /* ------------------------------ templates ----------------------------- */

  /**
   * Readable by whoever administers the system as well as by the messaging
   * module's own users.
   *
   * The workflow rule editor lives in the settings screen and now picks a
   * template rather than carrying its own text; somebody configuring
   * automation without the messaging permission would otherwise be shown an
   * empty list and no way to fill it. Reading a template's wording is not a
   * privilege worth separating from `settings`, which already edits the rules
   * that send it.
   */
  app.get("/api/messaging/templates", async (req, res) => {
    const user = await deps.requireAuth(req, res);
    if (!user) return;
    if (!hasPermission(user, "messaging") && !hasPermission(user, "settings")) {
      res.status(403).json({ success: false, error: "شما اجازه دسترسی به این بخش را ندارید." });
      return;
    }
    try {
      res.json({ success: true, templates: await listTemplates() });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/templates");
    }
  });

  app.post("/api/messaging/templates", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const template = await createTemplate(pick<TemplateInput>(req.body, TEMPLATE_WRITABLE));
      res.status(201).json({ success: true, template });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/templates");
    }
  });

  app.put("/api/messaging/templates/:id", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const template = await updateTemplate(
        req.params.id,
        pick<TemplateInput>(req.body, TEMPLATE_WRITABLE),
      );
      res.json({ success: true, template });
    } catch (err) {
      sendError(res, err, "PUT /api/messaging/templates/:id");
    }
  });

  app.delete("/api/messaging/templates/:id", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      await deleteTemplate(req.params.id);
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, "DELETE /api/messaging/templates/:id");
    }
  });

  /* ------------------------------- variables ---------------------------- */

  /**
   * What a template can say about this customer and project.
   *
   * Resolved on the server because the values come from records the browser has
   * not loaded, and because the preview must use the same substitution the send
   * will — a preview built from a different source is a preview of nothing.
   */
  app.get("/api/messaging/variables", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const values = await messageVariables(
        typeof req.query.customerId === "string" ? req.query.customerId : null,
        typeof req.query.projectId === "string" ? req.query.projectId : null,
        typeof req.query.proformaId === "string" ? req.query.proformaId : null,
        undefined,
        { channel: isChannel(req.query.channel) ? req.query.channel : null },
      );
      res.json({ success: true, variables: values });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/variables");
    }
  });

  /* -------------------------------- outbox ------------------------------ */

  /**
   * Registered ahead of `/api/messaging/messages/:id/...`, so "summary" is not
   * matched as an id.
   */
  /* -------------------------------- inbox -------------------------------- */

  /*
   * «صندوق دریافتی»: what customers wrote to the Bale bot. The module's own key,
   * like the outbox — reading a customer's reply is ordinary messaging work.
   * The fixed paths are registered before `/inbox/:id/read`.
   */
  app.get("/api/messaging/inbox", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const q = parseListQuery(req.query as Record<string, unknown>, INBOX_SORTABLE, []);
      const result = await listInbox(q, {
        unread: req.query.unread === "true",
        customerId: typeof req.query.customerId === "string" ? req.query.customerId : null,
        chatId: typeof req.query.chatId === "string" ? req.query.chatId : null,
      });
      res.json({ success: true, ...result, poll: inboxPollReport() });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/inbox");
    }
  });

  app.get("/api/messaging/inbox/unread", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      res.json({ success: true, unread: await unreadInboxCount() });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/inbox/unread");
    }
  });

  app.post("/api/messaging/inbox/poll", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      res.json({ success: true, poll: await pollInbox() });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/inbox/poll");
    }
  });

  app.post("/api/messaging/inbox/read-all", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      res.json({ success: true, marked: await markInboxRead(null, user) });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/inbox/read-all");
    }
  });

  app.post("/api/messaging/inbox/link", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const chatId = String(body.chatId ?? "").trim();
      const customerId = String(body.customerId ?? "").trim();
      if (!chatId || !customerId) {
        res.status(400).json({ success: false, error: "گفتگو و مشتری را مشخص کنید." });
        return;
      }
      const result = await linkInboxChat(chatId, customerId);
      if (!result.ok) {
        res.status(404).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, linked: result.linked });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/inbox/link");
    }
  });

  app.post("/api/messaging/inbox/:id/reply", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const result = await replyToInbox(req.params.id, String((req.body ?? {}).body ?? ""), user);
      if (!result.ok) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }
      res.status(201).json({ success: true, messageId: result.messageId });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/inbox/:id/reply");
    }
  });

  app.post("/api/messaging/inbox/:id/read", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      res.json({ success: true, marked: await markInboxRead([req.params.id], user) });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/inbox/:id/read");
    }
  });

  app.get("/api/messaging/summary", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      res.json({ success: true, summary: await messageSummary() });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/summary");
    }
  });

  app.get("/api/messaging/messages", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const q = parseListQuery(
        req.query as Record<string, unknown>,
        MESSAGE_SORTABLE,
        MESSAGE_FILTERABLE,
      );
      const result = await listMessages(q, {
        status: req.query.status,
        channel: req.query.channel,
        customerId: req.query.customerId,
        projectId: req.query.projectId,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "GET /api/messaging/messages");
    }
  });

  app.post("/api/messaging/send", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const result = await sendManual(pick<ManualSendInput>(req.body, SEND_WRITABLE), user);
      if (!result.queued) {
        // A refusal to send is an answer about the data, not a server fault:
        // "this customer opted out" needs to reach the user as their own words.
        res.status(400).json({ success: false, error: result.reason ?? "ارسال پیام ممکن نشد." });
        return;
      }
      res.status(201).json({ success: true, messageId: result.messageId });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/send");
    }
  });

  app.post("/api/messaging/messages/:id/cancel", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const cancelled = await cancelMessage(req.params.id);
      if (!cancelled) {
        res.status(409).json({ success: false, error: "این پیام دیگر در صف ارسال نیست." });
        return;
      }
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/messages/:id/cancel");
    }
  });

  app.post("/api/messaging/messages/:id/retry", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const queued = await retryMessage(req.params.id);
      if (!queued) {
        res.status(409).json({ success: false, error: "فقط پیام‌های ناموفق قابل ارسال مجدد هستند." });
        return;
      }
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/messages/:id/retry");
    }
  });

  /** The manual equivalent of the worker's tick, for when somebody is waiting. */
  app.post("/api/messaging/run-queue", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      res.json({ success: true, ...(await processQueue()) });
    } catch (err) {
      sendError(res, err, "POST /api/messaging/run-queue");
    }
  });
}
