import { getDb } from "../../db";
import { AuthUser, canSeeCosts } from "../../auth";
import { loadSettings } from "../../settings";
import { getTodayShamsi } from "../../../dateUtils";
import {
  AssistantConfig, DEFAULT_ASSISTANT_CONFIG, assistantUnavailableReason,
  buildSystemPrompt, resolveAssistantConfig,
} from "../../../utils/assistant";
import { AssistantProposal } from "../../../utils/assistantActions";
import { ChatMessage, type ChatToolDefinition, chat } from "./provider";
import { AssistantTool, assistantTools, durationAdjustment, durationTool, projectLossReasonsTool, toolDefinitions } from "./tools";
import { assistantActionsFor, prepareProposal } from "./actions";
import type { AssistantDurationReport } from "../../../utils/assistantReports";
import { isDurationListFollowUp, reopenDurationReport } from "./durationReports";
import { initialReadTools, requestedReadTools, requestDataTool } from "./toolScope";
import { normalizePersianName } from "../../../utils/customerLabel";

/**
 * The assistant: configuration, credentials, and the loop that turns a question
 * into an answer.
 *
 * The loop is deliberately here rather than in the browser. Everything it reads
 * goes through the same services the REST API uses, so record-level visibility
 * and cost redaction hold — and the API key never leaves this process, which is
 * the whole reason the credential is a row in its own table rather than a field
 * on the settings document every browser loads.
 */

const CREDENTIAL_ID = "default";

/* ------------------------------ credentials ------------------------------ */

export async function loadApiKey(): Promise<string | null> {
  const row = await getDb().assistantCredentials.findUnique({ where: { id: CREDENTIAL_ID } });
  return row?.apiKey?.trim() || null;
}

/**
 * Stores a key. A blank value means "leave what is there" — the same rule the
 * messaging providers and the password fields follow, because the screen never
 * receives the stored value and so cannot send it back.
 */
export async function saveApiKey(apiKey: string | null | undefined): Promise<void> {
  const value = String(apiKey ?? "").trim();
  if (!value) return;
  const db = getDb();
  await db.assistantCredentials.upsert({
    where: { id: CREDENTIAL_ID },
    create: { id: CREDENTIAL_ID, apiKey: value },
    update: { apiKey: value, updatedAt: new Date() },
  });
}

export async function clearApiKey(): Promise<void> {
  const db = getDb();
  await db.assistantCredentials.upsert({
    where: { id: CREDENTIAL_ID },
    create: { id: CREDENTIAL_ID, apiKey: null },
    update: { apiKey: null, updatedAt: new Date() },
  });
}

/** Enough of the key to recognise it, and not enough to use it. */
export function maskKey(key: string | null): string | null {
  if (!key) return null;
  if (key.length <= 8) return "•".repeat(key.length);
  return `${key.slice(0, 4)}${"•".repeat(6)}${key.slice(-4)}`;
}

/* -------------------------------- config --------------------------------- */

export async function loadAssistantConfig(): Promise<AssistantConfig> {
  const settings = await loadSettings() as { assistant?: Partial<AssistantConfig> } | undefined;
  return resolveAssistantConfig(settings?.assistant ?? DEFAULT_ASSISTANT_CONFIG);
}

/* --------------------------------- run ----------------------------------- */

export interface AssistantTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AssistantAnswer {
  ok: boolean;
  reply?: string;
  error?: string;
  /** Which tools ran, in order — shown under the answer so it can be checked. */
  steps?: { tool: string; arguments: string; ok: boolean }[];
  /**
   * Writes the assistant has prepared and nobody has approved.
   *
   * They are stored server-side; this is the summary the panel draws a confirm
   * card from. Nothing in the database has changed because one of these exists.
   */
  proposals?: AssistantProposal[];
  reports?: AssistantDurationReport[];
  usage?: { promptTokens: number; completionTokens: number };
}

/** A tool result, trimmed to something a context window can hold. */
function serialiseResult(value: unknown): { content: string; complete: boolean } {
  let text: string;
  try {
    text = JSON.stringify(value ?? null);
  } catch {
    return { content: JSON.stringify({ error: "نتیجهٔ این ابزار قابل ارسال نیست." }), complete: false };
  }
  if (text.length <= 24_000) return { content: text, complete: true };
  return {
    content: JSON.stringify({
      error: "نتیجه بزرگ‌تر از ظرفیت این مرحله بود. برای آمار کلی از ابزار گزارش مربوط استفاده کن. برای فهرست، با صفحهٔ کوچک‌تر دوباره درخواست بده.",
      truncated: true,
    }),
    complete: false,
  };
}

function asksOverallProjectLossReasons(question: string): boolean {
  const text = normalizePersianName(question).replace(/[؟?!.،]+$/, "").trim();
  // Only questions with no filters or references to an earlier result.
  return /^(?:(?:پر ?تکرار ?ترین|رایج ?ترین|شایع ?ترین|متداول ?ترین|بیشترین) )?(?:دلیل|دلایل|علت|علل) (?:باخت|شکست) پروژه ?ها(?: (?:چی|چیست|چی بود|چی بوده|چه بود|چه بوده|چه بوده است|چه بوده اند|کدام است|کدام بود|کدام بوده))?$/.test(text);
}

type LossReasonsResult = Awaited<ReturnType<typeof projectLossReasonsTool.run>>;

function formatProjectLossReasons(report: Exclude<LossReasonsResult, { error: string }>): string {
  if (report.totalProjects === 0) return "در پروژه‌های قابل‌دسترسی، پروژه‌ای با وضعیت «باخته» وجود ندارد.";

  const number = new Intl.NumberFormat("fa-IR");
  const count = (n: number) => number.format(n);
  const escape = (reason: string) => reason.replace(/[\\`*_\[\]<>|~&]/g, "\\$&");
  const scope = `مبنا، همهٔ **${count(report.totalProjects)} پروژهٔ باختهٔ قابل‌دسترسی** است.`;
  const leader = report.reasons[0];
  if (!leader) return `برای هیچ‌یک از **${count(report.totalProjects)} پروژهٔ باختهٔ قابل‌دسترسی** دلیلی در گزارش پیدا نشد.`;
  const headline = report.reasons[1]?.count === leader.count
    ? `چند دلیل با **${count(leader.count)} پروژه** در رتبهٔ اول مشترک‌اند.`
    : `پرتکرارترین دلیل باخت **«${escape(leader.reason)}»** بوده، با **${count(leader.count)} پروژه** (${count(leader.share)}٪).`;

  return [
    headline,
    scope,
    [
      "| دلیل باخت | تعداد پروژه | سهم از کل |",
      "| --- | ---: | ---: |",
      ...report.reasons.map((row) => `| ${escape(row.reason)} | ${count(row.count)} | ${count(row.share)}٪ |`),
    ].join("\n"),
    report.missingReasons > 0 ? `برای **${count(report.missingReasons)} پروژه** دلیلی در گزارش پیدا نشد.` : "",
    report.distinctReasons > report.reasons.length
      ? `جدول ${count(report.reasons.length)} دلیل اول از ${count(report.distinctReasons)} دلیل ثبت‌شده را نشان می‌دهد.` : "",
  ].filter(Boolean).join("\n\n");
}

/** Tool arguments, or an empty object when the model produced nothing valid. */
function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const previousDurationTool: ChatToolDefinition = {
  name: "reopen_duration_report",
  description: "فهرست کامل یا اصلاح معیار حذف موارد پرت در همان آخرین گزارش مدت. بازه، پروژه و مشتری قبلی حفظ می‌شوند.",
  parameters: {
    type: "object",
    properties: {
      maxDays: { type: "integer", minimum: 0, description: "فقط اگر کاربر سقف جدید را به روز گفته است." },
      excludeOutliers: { type: "boolean", description: "true برای حذف آماری به درخواست کاربر، false برای برداشتن فیلتر حذف." },
    },
    additionalProperties: false,
  },
};

function modelDurationSummary(report: AssistantDurationReport) {
  const { id: _id, showRows: _showRows, projects: _projects, ...summary } = report;
  return { ...summary, displayedByErp: true };
}

export async function askAssistant(
  history: AssistantTurn[],
  user: AuthUser,
  priorReportId?: string,
): Promise<AssistantAnswer> {
  const config = await loadAssistantConfig();
  const last = history.at(-1);
  if (config.enabled && priorReportId && last?.role === 'user' && isDurationListFollowUp(last.content)) {
    const report = await reopenDurationReport(priorReportId, user);
    return 'error' in report ? { ok: false, error: report.error } : { ok: true, reports: [report] };
  }
  const apiKey = await loadApiKey();

  const unavailable = assistantUnavailableReason(config, !!apiKey);
  if (unavailable) return { ok: false, error: unavailable };

  const settings = await loadSettings() as { companyInfo?: { name?: string } } | undefined;
  return runAssistantTurn({ history, user, priorReportId, config, apiKey: apiKey!, companyName: settings?.companyInfo?.name });
}

export async function runAssistantTurn(input: {
  history: AssistantTurn[];
  user: AuthUser;
  priorReportId?: string;
  config: AssistantConfig;
  apiKey: string;
  companyName?: string;
}, tools = assistantTools(), callModel = chat): Promise<AssistantAnswer> {
  const { history, user, priorReportId, config, apiKey, companyName } = input;
  const byName = new Map<string, AssistantTool>(tools.map((t) => [t.definition.name, t]));
  const todayJalali = getTodayShamsi();
  const question = history.at(-1);
  const lossTool = byName.get(projectLossReasonsTool.definition.name);
  if (lossTool && question?.role === "user" && asksOverallProjectLossReasons(question.content)) {
    const step = { tool: lossTool.definition.name, arguments: "{}" };
    try {
      const report = await lossTool.run({}, { user, todayJalali }) as LossReasonsResult;
      if ("error" in report) return { ok: false, error: report.error, steps: [{ ...step, ok: false }] };
      return { ok: true, reply: formatProjectLossReasons(report), steps: [{ ...step, ok: true }] };
    } catch (err) {
      console.error("assistant project loss report failed", err);
      return { ok: false, error: "گزارش دلایل باخت در حال حاضر از ERP قابل دریافت نیست.", steps: [{ ...step, ok: false }] };
    }
  }

  /*
   * The action tools, when they are switched on and this user may write.
   *
   * They are offered as ordinary tools because that is how a model is able to
   * fill one in — it asks for the customer, reads the products, then calls it —
   * but calling one *prepares* a proposal and returns a sentence saying so.
   * There is no path from here to a row in the database; that is
   * `confirmProposal`, and it runs when a person presses a button.
   */
  const actions = config.allowActions ? assistantActionsFor(user) : [];
  const actionByName = new Map(actions.map((a) => [a.definition.name, a]));
  const scoped = config.maxToolCalls >= 3;
  const enabledReadTools = new Set(initialReadTools);
  const fixedDefinitions = [
    ...(scoped ? [requestDataTool] : []),
    ...(priorReportId ? [previousDurationTool] : []),
    ...actions.map((a) => a.definition),
  ];

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: buildSystemPrompt({
        companyName: companyName || "ابزار تامین آرشیا",
        todayJalali,
        userName: user.fullName || user.username || "کاربر",
        canSeeCosts: canSeeCosts(user),
        actionsAllowed: config.allowActions,
        actions: actions.map((a) => ({ name: a.name, label: a.label })),
        extra: config.systemPrompt,
      })
        + (scoped ? "\nاگر ابزار خواندن لازم هنوز در فهرست فعلی نیست، اول با request_erp_data فقط حوزه‌های لازم را فعال کن و بعد ابزار مربوط را صدا بزن." : "")
        + (priorReportId ? "\nبرای فهرست یا تنظیم حذف دادهٔ پرت روی همان گزارش قبلی، reopen_duration_report را اجرا کن." : ""),
    },
    ...history.slice(-20).map((turn) => ({
      role: turn.role,
      content: String(turn.content ?? ""),
    }) as ChatMessage),
  ];

  const steps: { tool: string; arguments: string; ok: boolean }[] = [];
  const proposals: AssistantProposal[] = [];
  const reports: AssistantDurationReport[] = [];
  let promptTokens = 0;
  let completionTokens = 0;

  for (let round = 0; round < config.maxToolCalls; round++) {
    const offered = scoped ? tools.filter((tool) => enabledReadTools.has(tool.definition.name)) : tools;
    const result = await callModel({
      baseUrl: config.baseUrl,
      apiKey,
      model: config.model,
      messages,
      tools: [...toolDefinitions(offered), ...fixedDefinitions],
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      timeoutSeconds: config.timeoutSeconds,
    });

    if (!result.ok) return reports.length > 0
      ? { ok: true, reports, steps, proposals }
      : { ok: false, error: result.error, steps };
    promptTokens += result.usage?.promptTokens ?? 0;
    completionTokens += result.usage?.completionTokens ?? 0;

    const calls = result.toolCalls ?? [];
    if (calls.length === 0) {
      return {
        ok: true,
        reply: result.content?.trim()
          || (proposals.length > 0
            ? "پیشنهاد آماده است؛ خلاصه را ببینید و در صورت تایید ثبت کنید."
            : reports.length > 0 ? undefined : "پاسخی تولید نشد."),
        steps,
        proposals,
        reports,
        usage: { promptTokens, completionTokens },
      };
    }

    messages.push({ role: "assistant", content: result.content ?? "", tool_calls: calls });

    for (const call of calls) {
      const action = actionByName.get(call.name);
      if (action) {
        const prepared = await prepareProposal(action, parseArgs(call.arguments), {
          user, todayJalali,
        });
        const failed = "error" in prepared;
        steps.push({ tool: call.name, arguments: call.arguments, ok: !failed });
        if (!failed) proposals.push(prepared);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(failed
            ? { error: (prepared as { error: string }).error }
            : {
                status: "awaiting_confirmation",
                proposalId: (prepared as AssistantProposal).id,
                note: "پیشنهاد آماده شد و خلاصه‌اش برای تایید به کاربر نشان داده"
                  + " می‌شود. هنوز هیچ چیزی ثبت نشده است. همین را کوتاه به کاربر"
                  + " بگو و دوباره این ابزار را صدا نزن.",
              }),
        });
        continue;
      }

      const tool = byName.get(call.name);
      const reopen = !!priorReportId && call.name === previousDurationTool.name;
      const requestData = scoped && call.name === requestDataTool.name;
      if ((!tool || !offered.includes(tool)) && !reopen && !requestData) {
        steps.push({ tool: call.name, arguments: call.arguments, ok: false });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({ error: scoped
            ? "این ابزار فعلاً فعال نیست. حوزهٔ لازم را با request_erp_data درخواست کن."
            : "این ابزار در دسترس نیست." }),
        });
        continue;
      }

      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(call.arguments || "{}") as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error("Expected object");
      } catch {
        // Malformed arguments are the model's mistake to correct, not ours to
        // guess at — it gets told and tries again.
        steps.push({ tool: call.name, arguments: call.arguments, ok: false });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({ error: "آرگومان‌ها JSON معتبر نبودند." }),
        });
        continue;
      }

      try {
        let value: unknown;
        if (requestData) {
          const names = requestedReadTools(parsed.domains);
          if (!names) value = { error: "یک تا سه حوزه از فهرست مجاز را مشخص کن." };
          else {
            for (const name of names) enabledReadTools.add(name);
            value = { enabled: names, note: "حالا ابزار لازم را فراخوانی کن تا داده خوانده شود." };
          }
        } else if (reopen) {
          const adjustment = durationAdjustment(parsed);
          const report = 'error' in adjustment ? adjustment : await reopenDurationReport(
            priorReportId!, user, parsed.maxDays !== undefined || parsed.excludeOutliers !== undefined ? adjustment : undefined,
          );
          if ('error' in report) value = report;
          else {
            reports.push(report);
            value = modelDurationSummary(report);
          }
        } else if (tool === durationTool) {
          const result = await durationTool.run(parsed, { user, todayJalali });
          if (!('report' in result) || !result.report) value = result;
          else {
            reports.push(result.report);
            value = modelDurationSummary(result.report);
          }
        } else {
          value = await tool!.run(parsed, { user, todayJalali });
        }
        const { content, complete } = serialiseResult(value);
        const ok = complete && !(value && typeof value === 'object' && 'error' in value);
        steps.push({ tool: call.name, arguments: call.arguments, ok });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content,
        });
      } catch (err) {
        /*
         * A failing tool is reported to the model rather than to the user.
         *
         * It can often recover — ask for a smaller page, use a different tool —
         * and a question that ends in a stack trace helps nobody.
         */
        steps.push({ tool: call.name, arguments: call.arguments, ok: false });
        console.error(`assistant tool ${call.name} failed`, err);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({
            error: "این داده در حال حاضر از ERP قابل دریافت نیست.",
          }),
        });
      }
    }
  }

  if (reports.length) return { ok: true, reports, steps, proposals, usage: { promptTokens, completionTokens } };
  return {
    ok: false,
    error: `پاسخ در ${config.maxToolCalls} مرحله جمع نشد. سوال را کوچک‌تر بپرسید یا سقف مراحل را در تنظیمات بالا ببرید.`,
    steps,
    proposals,
  };
}

/** Proves the credentials work, without touching any of the tools. */
export async function testAssistant(): Promise<{ ok: boolean; error?: string; reply?: string }> {
  const config = await loadAssistantConfig();
  const apiKey = await loadApiKey();
  if (!apiKey) return { ok: false, error: "کلید API ثبت نشده است." };
  if (!config.baseUrl || !config.model) {
    return { ok: false, error: "آدرس پایه و نام مدل را کامل کنید." };
  }

  const result = await chat({
    baseUrl: config.baseUrl,
    apiKey,
    model: config.model,
    messages: [{ role: "user", content: "بگو: اتصال برقرار است." }],
    /*
     * The configured temperature, not a hardcoded one.
     *
     * It was 0 here while the settings screen offered a box to change it, so
     * the test button exercised a request nobody had configured — and a model
     * that accepts only its own default answered 400 however the setting was
     * left. A connection test that does not send what the assistant sends is
     * testing the wrong thing.
     */
    temperature: config.temperature,
    maxTokens: 32,
    timeoutSeconds: Math.min(config.timeoutSeconds, 30),
  });

  return result.ok
    ? { ok: true, reply: result.content?.trim() || "" }
    : { ok: false, error: result.error };
}
