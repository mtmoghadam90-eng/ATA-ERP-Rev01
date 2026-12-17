import type { AuthUser } from "../../auth";
import { authenticatedAccessCurrent } from "../userService";
import { buildResponsesBody, callResponsesProvider } from "./responsesProvider";

export interface ChatToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
}

export interface ChatToolCall {
  id: string;
  name: string;
  /** Raw JSON text, as the model produced it. Parsed by the caller. */
  arguments: string;
}

/**
 * A user message may carry pictures alongside its text.
 *
 * The OpenAI-compatible shape for that is an array of parts rather than a
 * string, and only a vision model accepts it — one that does not answers 400,
 * which `describeFailure` reports as the provider's own refusal rather than as
 * a fault here.
 */
export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "input_file"; filename: string; file_data: string };

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ChatContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[]; responseItems?: Record<string, unknown>[] }
  | { role: "tool"; content: string; tool_call_id: string };

export interface ChatResult {
  ok: boolean;
  content?: string;
  toolCalls?: ChatToolCall[];
  responseItems?: Record<string, unknown>[];
  error?: string;
  timedOut?: boolean;
  fileInputRejected?: boolean;
  usage?: { promptTokens: number; completionTokens: number };
  /** The request was blocked locally or explicitly refused before inference. */
  definitelyUnbilled?: boolean;
}

export interface ChatRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  usageContext?: { actor: AuthUser; feature: 'chat' | 'project-intake' | 'product-advisor' | 'workflow-draft' | 'connection-test' };
  messages: ChatMessage[];
  tools?: ChatToolDefinition[];
  requireTool?: boolean;
  /** null leaves it to the model — see `AssistantConfig.temperature`. */
  temperature?: number | null;
  maxTokens: number;
  timeoutSeconds: number;
}

export async function chat(request: ChatRequest, prepareFileFallback?: () => Promise<boolean>): Promise<ChatResult> {
  const result = await callWithUsage(request);
  if (!result.fileInputRejected || !prepareFileFallback || !await prepareFileFallback()) return result;
  return callWithUsage(request);
}

async function callWithUsage(request: ChatRequest): Promise<ChatResult> {
  const actor = request.usageContext?.actor;
  if (!actor) return callResponsesProvider(request);
  const { reserveAssistantUsage, settleAssistantUsage } = await import("./usage");
  let reservation: Awaited<ReturnType<typeof reserveAssistantUsage>>;
  try {
    reservation = await reserveAssistantUsage(request, Buffer.byteLength(buildResponsesBody(request), "utf8"));
  } catch (err) {
    console.error("[assistant] reservation failed", err);
    return {ok:false,error:"کنترل سقف مصرف ممکن نشد؛ درخواست به سرویس ارسال نشد."};
  }
  if ("error" in reservation) return {ok:false,error:reservation.error};
  const stillAuthorized = () => authenticatedAccessCurrent(actor).catch(() => false);
  const result = await callResponsesProvider(request, stillAuthorized);
  try {
    await settleAssistantUsage(reservation, result);
  } catch (err) {
    console.error("[assistant] settlement failed; reservation retained", err);
  }
  return result.ok && !await stillAuthorized()
    ? { ok: false, error: "اعتبار نشست یا دسترسی کاربر تغییر کرده است." }
    : result;
}
