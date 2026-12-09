import { ListResponse, api } from "./client";
import type { Channel } from "../utils/messaging";

/**
 * Messaging endpoints.
 *
 * A provider's credentials are never carried by any of these. The list answers
 * with a masked hint per secret field, and a save that omits a secret keeps the
 * stored one — so there is no request and no response on this seam that could
 * put an API key in a browser.
 */

export interface ProviderSummary {
  channel: Channel;
  active: boolean;
  /** Everything about the channel that is not a secret. */
  config: Record<string, unknown>;
  /** Secret field name -> a masked hint, or null when nothing is stored. */
  secrets: Record<string, string | null>;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
}

export interface BaleChatRow {
  id: string;
  name: string;
  type: string;
}

/**
 * Where the company's own WhatsApp line stands.
 *
 * `qrImage` is a data URI the **server** drew, not the raw code: a QR library in
 * the client bundle would be carried by every page load for a panel somebody
 * opens once. It is null whenever no code is waiting, which is most of the time.
 */
export interface WhatsappStatus {
  state: string;
  /** Whether credentials for a device are stored at all. */
  linked: boolean;
  qr: string | null;
  qrImage: string | null;
  linkedNumber: string | null;
  lastError: string | null;
  since: string;
  /** True when the socket is held on a relay. Never carries its address. */
  relay?: boolean;
  /** Which half a failure belongs to — the route, the account, or the config. */
  failureKind?: string | null;
}

/**
 * The Telegram session's status.
 *
 * Deliberately the **same shape**, because the panel that draws it is one
 * component with two call sites: a second, nearly-identical panel is how the two
 * come to disagree about what «قطع شده» looks like, which is a screen somebody
 * has to learn twice. `linkedAccount` is the one field that differs in name,
 * since what Telegram reports is a `@username` rather than a phone line.
 */
export interface TelegramStatus {
  state: string;
  /** Whether a signed-in session is stored at all. */
  linked: boolean;
  qr: string | null;
  qrImage: string | null;
  linkedAccount: string | null;
  lastError: string | null;
  since: string;
  /** True when the session is held on a relay. Never carries its address. */
  relay?: boolean;
  /** Which half a failure belongs to — route, account, config, flood, recipient. */
  failureKind?: string | null;
  /**
   * Why the channel is not configured at all, or null.
   *
   * Its own field rather than a `lastError`, because «API ID ثبت نشده» is not a
   * failure of a connection that was tried — nothing was tried — and reporting
   * it as one sends somebody to check a network that is fine.
   */
  configProblem?: string | null;
}

export interface MessageTemplateRow {
  id: string;
  name: string;
  channel: string;
  subject: string | null;
  body: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRow {
  id: string;
  channel: string;
  recipient: string;
  recipientName: string | null;
  subject: string | null;
  body: string;
  status: string;
  scheduledAt: string;
  scheduledAtJalali: string | null;
  sentAtJalali: string | null;
  attempts: number;
  lastError: string | null;
  dryRun: boolean;
  workflowRuleName: string | null;
  createdByName: string | null;
  createdAt: string;
  customer: { id: string; companyName: string } | null;
  project: { id: string; code: string; name: string } | null;
}

export interface SendInput {
  customerId?: string | null;
  projectId?: string | null;
  channel?: string | null;
  templateId?: string | null;
  subject?: string | null;
  body?: string | null;
  /** Jalali date and "HH:MM". Both absent means as soon as the queue runs. */
  scheduledDate?: string | null;
  scheduledTime?: string | null;
}

/** A message a customer sent to the company. */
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
  receivedAt: string;
  readAt: string | null;
  readByName: string | null;
}

/** An answer sent into a chat from the inbox, drawn in the conversation. */
export interface InboxReply {
  id: string;
  chatId: string;
  body: string;
  status: string;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
  createdByName: string | null;
}

export interface InboxChannelPoll {
  at: string;
  ok: boolean;
  received: number;
  error: string | null;
  configured: boolean;
}

export interface InboxPoll {
  bale: InboxChannelPoll;
  sms: InboxChannelPoll | null;
}

export const messagingApi = {
  /* inbox — the module's own permission */
  inbox: (query: Record<string, string | number | undefined>) =>
    api.get<ListResponse<InboxRow> & { unread: number; replies?: InboxReply[]; poll: InboxPoll | null }>("/api/messaging/inbox", query),
  inboxUnread: () => api.get<{ unread: number }>("/api/messaging/inbox/unread").then((r) => r.unread),
  pollInbox: () => api.post<{ poll: InboxPoll }>("/api/messaging/inbox/poll", {}).then((r) => r.poll),
  readAllInbox: () => api.post<{ marked: number }>("/api/messaging/inbox/read-all", {}).then((r) => r.marked),
  readInbox: (id: string) => api.post<{ marked: number }>(`/api/messaging/inbox/${id}/read`, {}).then((r) => r.marked),
  replyInbox: (id: string, body: string) =>
    api.post<{ messageId: string }>(`/api/messaging/inbox/${id}/reply`, { body }).then((r) => r.messageId),
  linkInbox: (chatId: string, customerId: string) =>
    api.post<{ linked: number }>("/api/messaging/inbox/link", { chatId, customerId }).then((r) => r.linked),

  /* providers — `settings` permission */
  providers: () =>
    api.get<{ providers: ProviderSummary[] }>("/api/messaging/providers")
      .then((r) => r.providers),

  saveProvider: (channel: string, input: { active?: boolean; config?: Record<string, unknown> }) =>
    api.put<{ providers: ProviderSummary[] }>(`/api/messaging/providers/${channel}`, input)
      .then((r) => r.providers),

  /**
   * Sends one message straight out, past the queue.
   *
   * The person is standing there waiting to hear whether their credentials
   * work; a result that arrives a minute later through the queue answers a
   * question they have stopped asking.
   */
  testProvider: (channel: string, recipient: string, body?: string) =>
    api.post<{ ok: boolean; error?: string }>(
      `/api/messaging/providers/${channel}/test`, { recipient, body },
    ),

  /**
   * The chats a bot has recently heard from, with their numeric ids.
   *
   * Bale only. Its `chat_id` is a number the customer cannot read off their own
   * screen, so this is the only way the field on the customer form gets filled.
   */
  providerChats: (channel: string) =>
    api.get<{ ok: boolean; chats: BaleChatRow[]; error?: string }>(
      `/api/messaging/providers/${channel}/chats`,
    ),

  /* WhatsApp — the company's own line, as a linked device */

  /**
   * Polled by the panel while it is open, and **opens no socket**.
   *
   * That is the whole reason it is a separate call from `whatsappLink` below:
   * connecting as a side effect of being looked at would raise a pairing code
   * every few seconds for anybody who left the screen open, which is itself
   * traffic WhatsApp counts against the number.
   */
  whatsappStatus: () =>
    api.get<{ success: boolean } & WhatsappStatus>("/api/messaging/whatsapp/status"),

  /** Opens the link, raising a code to scan when no device is linked yet. */
  whatsappLink: () =>
    api.post<{ success: boolean } & WhatsappStatus>("/api/messaging/whatsapp/link", {}),

  /** Removes the device from the account and forgets its credentials. */
  whatsappUnlink: () =>
    api.post<{ success: boolean } & WhatsappStatus>("/api/messaging/whatsapp/unlink", {}),

  /** The Telegram session's three doors, the same shape as WhatsApp's. */
  telegramStatus: () =>
    api.get<{ success: boolean } & TelegramStatus>("/api/messaging/telegram/status"),
  /**
   * `password` is the account's two-step secret, when it has one.
   *
   * Sent for this one sign-in and **held by nothing** — not by this module, not
   * in the provider row, not in `settings`. The box on the panel is cleared as
   * soon as the request is sent, which is what makes «typed once» true rather
   * than a description of intent.
   */
  telegramLink: (password?: string) =>
    api.post<{ success: boolean } & TelegramStatus>(
      "/api/messaging/telegram/link", password ? { password } : {}),
  telegramUnlink: () =>
    api.post<{ success: boolean } & TelegramStatus>("/api/messaging/telegram/unlink", {}),

  /* templates */
  templates: () =>
    api.get<{ templates: MessageTemplateRow[] }>("/api/messaging/templates")
      .then((r) => r.templates),

  createTemplate: (input: Partial<MessageTemplateRow>) =>
    api.post<{ template: MessageTemplateRow }>("/api/messaging/templates", input)
      .then((r) => r.template),

  updateTemplate: (id: string, input: Partial<MessageTemplateRow>) =>
    api.put<{ template: MessageTemplateRow }>(`/api/messaging/templates/${id}`, input)
      .then((r) => r.template),

  deleteTemplate: (id: string) =>
    api.delete<Record<string, never>>(`/api/messaging/templates/${id}`),

  /**
   * What a template can say about this customer and project.
   *
   * Resolved on the server so the preview uses the same substitution the send
   * will — a preview built from a different source previews nothing.
   */
  variables: (query: { customerId?: string; projectId?: string }) =>
    api.get<{ variables: Record<string, unknown> }>("/api/messaging/variables", query)
      .then((r) => r.variables),

  /* outbox */
  list: (query: Record<string, string | number | undefined>, signal?: AbortSignal) =>
    api.get<ListResponse<MessageRow>>("/api/messaging/messages", query, signal),

  summary: () =>
    api.get<{ summary: Record<string, number> }>("/api/messaging/summary")
      .then((r) => r.summary),

  send: (input: SendInput) =>
    api.post<{ messageId: string }>("/api/messaging/send", input),

  cancel: (id: string) =>
    api.post<Record<string, never>>(`/api/messaging/messages/${id}/cancel`, {}),

  retry: (id: string) =>
    api.post<Record<string, never>>(`/api/messaging/messages/${id}/retry`, {}),

  /** The manual equivalent of the worker's tick, for when somebody is waiting. */
  runQueue: () =>
    api.post<{ sent: number; failed: number }>("/api/messaging/run-queue", {}),
};
