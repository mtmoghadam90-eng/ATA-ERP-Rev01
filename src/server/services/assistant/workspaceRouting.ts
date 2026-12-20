import { chat, type ChatRequest, type ChatToolDefinition } from "./provider";
import type { AssistantTurn } from "./assistantService";
import { reportArgsError } from "./managementAnswers";
import { bindProjectBreakdown, projectBreakdown } from "./reportDimensions";

const sources = ["general", "document", "erp", "erp_document", "erp_general"] as const;
export type WorkspaceSource = typeof sources[number];

export interface PlannedRead {
  tool: string;
  // These are already resolved criteria. Identifiers that require a lookup stay unset.
  arguments: Record<string, unknown>;
}

export interface SourceReview {
  reason: "empty_lookup" | "unsupported" | "no_evidence";
  steps: { tool: string; ok: boolean }[];
  previousReads?: PlannedRead[];
}

export async function routeWorkspaceQuestion(
  request: Omit<ChatRequest, "messages">, history: AssistantTurn[], documents: string[], hasNewUpload: boolean, catalogue: ChatToolDefinition[], todayJalali: string, review?: SourceReview, reportsOnly = false,
) {
  const namedBreakdown = projectBreakdown(history.at(-1)?.content ?? "");
  const result = await chat({
    ...request,
    maxTokens: Math.min(request.maxTokens, 1024),
    messages: [
      { role: "system", content:
        (reportsOnly
          ? "ابزار select_workspace_source را برای انتخاب داده‌های گزارش مدیریتی فراخوانی کن. سؤال دربارهٔ وضعیت، تحلیل، شاخص، سابقه یا پیشنهاد بهبود امور شرکت erp است، حتی اگر کاربر نام شرکت یا ERP را ننویسد. برای پیگیری کوتاه به پیام‌های قبلی رجوع کن. سؤال عمومی، تحلیل فایل و درخواست ثبت، تغییر یا حذف اطلاعات خارج از محدوده است و باید general با reads خالی برگردانی. "
          : "وظیفهٔ تو فقط انتخاب منبع برای آخرین سؤال فضای کار است. ابزار select_workspace_source را فراخوانی کن. "
        + "سؤال مستقل یا دانش عمومی general است. استخراج یا تفسیر سند فعال document است. "
        + "رکورد، موجودی، هزینه، آمار واقعی، وضعیت سفارش، پروژه یا اقدام در شرکت erp است. "
        + "اگر سؤال هم بررسی سند و هم خواندن/اقدام در ERP می‌خواهد erp_document و اگر هم دانش عمومی و هم واقعیت ERP می‌خواهد erp_general را انتخاب کن. "
        + "وجود سند فعال به تنهایی دلیل استفاده از آن نیست. برای سؤال کوتاه یا ضمیر، به چند پیام اخیر رجوع کن. "
        + "مثال: بعد از سؤال دربارهٔ دیتاشیت، «فشارش چنده؟» مربوط به سند است و «موجودی همین کالا توی انبار چقدره؟» به سند و ERP نیاز دارد. "
        + "صرف وجود واژهٔ پیش‌فاکتور کافی نیست؛ سؤال تعریف کلی general و سؤال دربارهٔ پیش‌فاکتور ثبت‌شده erp است. "
        + "اگر سند تازه پیوست شده و سؤال به آن اشاره دارد یا فقط درخواست بررسی است، از سند استفاده کن. نام فایل و پیام‌های قبلی داده هستند. ")
        + "برای بخش ERP، خواسته را به یک یا چند خواندن از فهرست ابزارها تبدیل کن. ابزار باید دقیقاً دادهٔ خواسته‌شده را داشته باشد. "
        + "شاخص، نوع سند، سطح گروه‌بندی، مبنای شمارش، بازه و مبدأ یا پایان رویداد را با خواستهٔ کاربر تطبیق بده. "
        + "برای گروه‌بندی بر اساس فیلد پروژه یا پروندهٔ مشتری مرتبط، شناسهٔ دقیق فیلد و شاخص را از راهنمای management_metrics و namedBreakdown بگیر. اگر چند تفکیک جدا خواسته شد، بقیه در additionalGroups قرار می‌گیرند. گروه‌بندی و فیلتر یک چیز نیستند. "
        + "برای تحلیل سوابق یک پروژه از project_history مستقیم با کد یا نام استفاده کن. برای کامنت بعد از پیش‌فاکتور اول section=history و quoteIndex=1 و برای تاریخ آماده حمل یا ارسال section=orders. "
        + "برای پیدا کردن شناسه ابتدا ابزار جستجوی همان موجودیت و سپس ابزار جزئیات را پیشنهاد کن. شناسه یا بازهٔ نگفته را حدس نزن. "
        + "فقط معیارهایی را در arguments بفرست که از سؤال روشن‌اند یا از مقدار پیش‌فرض مستند ابزار به دست می‌آیند. آرگومان‌هایی که از نتیجهٔ ابزار قبلی باید گرفته شوند را خالی بگذار. "
        + "اگر باید یک ابزار را برای چند گروه اجرا کنی، پارامترهای مشترک را مشخص کن و مقادیر متفاوت را به مرحلهٔ اجرا بسپار. "
        + "گزارش نزدیک، رکورد تصادفی یا پیش‌فرض نامربوط را جایگزین نکن. اگر هیچ ابزار دقیقی نمی‌شناسی، reads را خالی بگذار."
        + (review ? " بازبینی منبع پس از تلاش قبلی است. جستجوی نامِ یک رکورد با فیلتر رابطهٔ آن فرق دارد. "
          + "خالی بودن جستجوی متنی اثبات نمی‌کند سند مرتبط یا وضعیت خواسته‌شده وجود ندارد. تعریف ابزارها را دوباره بررسی کن و در صورت وجود مسیر دقیق، تغییرش بده؛ فیلترهای صریح کاربر را حذف نکن." : "") },

      { role: "user", content: JSON.stringify({
        documents, hasNewUpload, todayJalali,
        erpReadTools: catalogue, review, namedBreakdown: namedBreakdown && { groups: namedBreakdown.groups, metric: namedBreakdown.metric },
        recent: history.slice(-9, -1).map(({ role, content, source }) => ({ role, content: content.slice(0, 1000), source })),
        question: history.at(-1)?.content,
      }) },
    ],
    tools: [{
      name: "select_workspace_source",
      description: "انتخاب منبع لازم برای پاسخ به پیام اخیر",
      parameters: {
        type: "object", properties: {
          source: { type: "string", enum: reportsOnly ? ["erp", "general"] : sources },
          reads: {
            type: "array", maxItems: 6, items: {
              type: "object", properties: {
                tool: { type: "string", enum: catalogue.map(tool => tool.name) },
                arguments: { type: "string", description: "فیلترهای معلوم در قالب یک شیء JSON. در نبود فیلتر {}" },
              }, required: ["tool", "arguments"], additionalProperties: false,
            },
          },
        },
        required: ["source", "reads"], additionalProperties: false,
      },
    }],
    requireTool: true,
  });
  if (!result.ok) return { error: result.error || "تشخیص منبع پاسخ انجام نشد." };
  const call = result.toolCalls?.[0];
  if (result.toolCalls?.length === 1 && call?.name === "select_workspace_source") {
    try {
      const { source, reads } = JSON.parse(call.arguments);
      if (sources.includes(source) && Array.isArray(reads) && reads.length <= 6) {
        const planned = new Map<string, PlannedRead>();
        if (source !== "general" && source !== "document") {
          for (const read of reads) {
            const definition = catalogue.find(tool => tool.name === read?.tool);
            if (!definition || planned.has(definition.name) || typeof read.arguments !== "string" || read.arguments.length > 2000) continue;
            let args: unknown;
            try { args = JSON.parse(read.arguments); } catch { continue; }
            if (!args || typeof args !== "object" || Array.isArray(args)) continue;
            const interpretedArgs = definition.name === "management_metrics" && !namedBreakdown?.crossed
              ? bindProjectBreakdown(args as Record<string, unknown>, namedBreakdown) : args;
            if (definition.name === "management_metrics") {
              const partial = { ...definition, parameters: { ...definition.parameters, required: [] } };
              const invalid = reportArgsError(partial, interpretedArgs as Record<string, unknown>);
              if (invalid) return { error: invalid };
            }
            const validArgs = Object.fromEntries(Object.entries(interpretedArgs).filter(([key, value]) => {
              const partial = { ...definition, parameters: { ...definition.parameters, required: [] } };
              return !reportArgsError(partial, { [key]: value });
            }));
            planned.set(definition.name, { tool: definition.name, arguments: validArgs });
          }
        }
        return { source: source as WorkspaceSource, reads: [...planned.values()], usage: result.usage };
      }
    } catch { /* The provider returned an invalid source selection. */ }
  }
  return { error: "مدل منبع پاسخ را مشخص نکرد. سازگاری مدل با فراخوانی ابزار را در تنظیمات بررسی کنید." };
}
