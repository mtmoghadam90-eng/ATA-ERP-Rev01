import { api } from "./client";
import type { WorkflowRule } from "../types";
import type { AssistantProposal } from "../utils/assistantActions";
import type { AssistantDurationReport, DurationReportPage, DurationReportView } from "../utils/assistantReports";
import type { WorkspaceReadiness } from "../utils/assistant";

export type { AssistantProposal } from "../utils/assistantActions";

/**
 * The dashboard assistant.
 *
 * The provider's API key is never carried by any of these: the config endpoint
 * answers with a masked hint, and saving one is a separate call that only ever
 * goes in the other direction.
 */

export interface AssistantStatus {
  /** Whether this user's account has the assistant permission. */
  allowed: boolean;
  /** Whether it is switched on in the settings. */
  enabled: boolean;
  /** Whether a provider key has been stored. */
  configured: boolean;
  actionsAllowed: boolean;
  generalQuestions: boolean;
}

export interface AssistantStep {
  tool: string;
  arguments: string;
  ok: boolean;
}

export interface AssistantAnswer {
  ok: boolean;
  reply?: string;
  error?: string;
  steps?: AssistantStep[];
  /** Writes the assistant has prepared. Nothing is stored until confirmed. */
  proposals?: AssistantProposal[];
  reports?: AssistantDurationReport[];
  usage?: { promptTokens: number; completionTokens: number };
  attachments?: {name:string;read:boolean;problem?:string}[];
}

export interface AssistantConfigResponse {
  config: {
    enabled: boolean;
    workspaceApiMode?: 'chat-completions' | 'responses';
    baseUrl: string;
    model: string;
    systemPrompt: string;
    temperature: number;
    maxTokens: number;
    maxToolCalls: number;
    timeoutSeconds: number;
    allowActions: boolean;
  };
  apiKeyHint: string | null;
  tools: { name: string; description: string }[];
  actions: { name: string; label: string; permissionKey: string; resource: string }[];
}

export type { SuggestedSpec } from "../utils/advisorSuggestion";
import type { NormalizedSuggestion } from "../utils/advisorSuggestion";

/**
 * A product the adviser proposes, in the shape a proforma line takes.
 *
 * Every id on it was resolved against the catalogue on the server — the model
 * is not trusted with a foreign key — so `productId`/`variantId` either name a
 * real record or are absent.
 */
export interface SuggestedItem extends NormalizedSuggestion {
  productCode?: string;
  brand?: string;
  unit?: string;
  imageUrl?: string;
  stockLevel?: number;
  priceRial?: number;
  unitCost?: number | null;
}

export interface AdvisorAnswer {
  ok: boolean;
  reply?: string;
  error?: string;
  items?: SuggestedItem[];
  attachments?: { name: string; read: boolean; problem?: string }[];
}

export interface WorkflowDraftAnswer {
  ok: boolean;
  error?: string;
  /** Null when nothing usable could be built — `refusal` says why. */
  rule: WorkflowRule | null;
  /** Persian sentences: what was dropped on the way back, and why. */
  warnings: string[];
  refusal: string | null;
  /** The model's own one-line description of the rule it drafted. */
  summary: string;
  /**
   * The wording for a message action that matched no stored template.
   *
   * The rule arrives with an empty `templateId` in that case — which the save
   * handler refuses — and this is what the screen drops into its «ساخت قالب
   * جدید» form so the text the assistant wrote is not retyped by hand. Saving
   * it still goes through `messagingApi.createTemplate`, which stays the one
   * writer of a template.
   */
  templateDraft: {
    actionIndex: number;
    name: string;
    subject: string;
    body: string;
  } | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export type ConversationDocument = {name:string;read:boolean;problem?:string};

export interface SavedAssistantTurn {
  role: "user" | "assistant";
  content: string;
  failed?: boolean;
  usage?: { promptTokens: number; completionTokens: number };
}

export const assistantApi = {
  conversations: (search = "", page = 1) =>
    api.get<{ rows: ConversationSummary[]; total: number }>("/api/assistant/conversations", { search, page }),
  createConversation: () =>
    api.post<{ conversation: ConversationSummary }>("/api/assistant/conversations", {}),
  conversation: (id: string) =>
    api.get<{ conversation: ConversationSummary; turns: SavedAssistantTurn[]; documents?: ConversationDocument[] }>(`/api/assistant/conversations/${encodeURIComponent(id)}`),
  sendConversation: (id: string, question: string, attachments: File[] = [], general = false) => {
    let body: FormData | { question: string; mode?: "general" } = general ? { question, mode: "general" } : { question };
    if (attachments.length) {
      const form = new FormData();
      form.append("question", question);
      for (const file of attachments) form.append("attachments", file);
      body = form;
    }
    return api.post<AssistantAnswer & { conversation: ConversationSummary; documents?: ConversationDocument[] }>(
      `/api/assistant/conversations/${encodeURIComponent(id)}/messages`, body,
    );
  },
  deleteConversation: (id: string) =>
    api.delete<{ deleted: boolean }>(`/api/assistant/conversations/${encodeURIComponent(id)}`),

  status: () => api.get<AssistantStatus>("/api/assistant/status"),

  ask: (messages: { role: "user" | "assistant"; content: string }[], reportId?: string) =>
    api.post<AssistantAnswer>("/api/assistant/chat", { messages, reportId }),

  durationReportPage: (id: string, view: DurationReportView, page: number, signal?: AbortSignal) =>
    api.get<DurationReportPage>(`/api/assistant/duration-reports/${encodeURIComponent(id)}`, { view, page }, signal),

  /*
   * Confirming sends an id and nothing else.
   *
   * The prepared payload stayed on the server precisely so the record written
   * is the one summarised on screen, and not whatever the browser last held.
   */
  confirmAction: (id: string) =>
    api.post<{ proposal: AssistantProposal }>(`/api/assistant/actions/${id}/confirm`, {}),

  cancelAction: (id: string) =>
    api.post<{ proposal: AssistantProposal }>(`/api/assistant/actions/${id}/cancel`, {}),

  /**
   * Reads a customer's enquiry and proposes items for the proforma.
   *
   * `attachments` are `/uploads/...` URLs from the ordinary upload endpoint;
   * the server reads the files itself rather than taking their contents from
   * the browser.
   */
  advise: (
    messages: { role: "user" | "assistant"; content: string }[],
    attachments: string[],
  ) => api.post<AdvisorAnswer>("/api/assistant/product-advisor", { messages, attachments }),

  /**
   * Turns a sentence into a workflow rule, for the editor to show.
   *
   * It writes nothing: the answer fills the form and the ordinary save button
   * is still what stores it. `warnings` says what the server dropped for not
   * being in the trigger catalogue, which is the half worth reading.
   */
  draftWorkflowRule: (description: string) =>
    api.post<WorkflowDraftAnswer>("/api/assistant/workflow-draft", { description }),

  /* settings */
  config: () => api.get<AssistantConfigResponse>("/api/assistant/config"),

  saveKey: (apiKey: string) =>
    api.put<{ apiKeyHint: string | null }>("/api/assistant/key", { apiKey }),

  clearKey: () =>
    api.put<{ apiKeyHint: string | null }>("/api/assistant/key", { clear: true }),

  test: () => api.post<{ ok: boolean; error?: string; reply?: string }>("/api/assistant/test", {}),
  testWorkspaceReadiness: () => api.postQuietly<WorkspaceReadiness>("/api/assistant/workspace-readiness", {}),
};
