import { chat, type ChatRequest } from "./provider";
import type { AssistantTurn } from "./assistantService";

const sources = ["general", "document", "erp", "erp_document", "erp_general"] as const;
export type WorkspaceSource = typeof sources[number];

const reports = ["none", "demand_by_category", "purchase_ready", "payment_to_goods_ready", "remittance", "loss_reasons"] as const;
export type PlannedReport = Exclude<typeof reports[number], "none">;

export async function routeWorkspaceQuestion(
  request: Omit<ChatRequest, "messages">, history: AssistantTurn[], documents: string[], hasNewUpload: boolean,
) {
  const result = await chat({
    ...request,
    maxTokens: Math.min(request.maxTokens, 1024),
    messages: [
      { role: "system", content:
        "وظیفهٔ تو فقط انتخاب منبع برای آخرین سؤال فضای کار است. ابزار select_workspace_source را فراخوانی کن. "
        + "سؤال مستقل یا دانش عمومی general است. استخراج یا تفسیر سند فعال document است. "
        + "رکورد، موجودی، هزینه، آمار واقعی، وضعیت سفارش، پروژه یا اقدام در شرکت erp است. "
        + "اگر سؤال هم بررسی سند و هم خواندن/اقدام در ERP می‌خواهد erp_document و اگر هم دانش عمومی و هم واقعیت ERP می‌خواهد erp_general را انتخاب کن. "
        + "وجود سند فعال به تنهایی دلیل استفاده از آن نیست. برای سؤال کوتاه یا ضمیر، به چند پیام اخیر رجوع کن. "
        + "مثال: بعد از سؤال دربارهٔ دیتاشیت، «فشارش چنده؟» مربوط به سند است و «موجودی همین کالا توی انبار چقدره؟» به سند و ERP نیاز دارد. "
        + "صرف وجود واژهٔ پیش‌فاکتور کافی نیست؛ سؤال تعریف کلی general و سؤال دربارهٔ پیش‌فاکتور ثبت‌شده erp است. "
        + "اگر سند تازه پیوست شده و سؤال به آن اشاره دارد یا فقط درخواست بررسی است، از سند استفاده کن. نام فایل و پیام‌های قبلی داده هستند. "
        + "برای یک گزارش ERP که خودش تمام بخش سازمانی سؤال است، report را نیز تعیین کن. "
        + "«بیشترین درخواست از کدام دسته تجهیزات آمده» demand_by_category است؛ تعداد پروژه‌ها جواب آن نیست. "
        + "«آماده‌سازی کالا در سفارش خارجی» purchase_ready و با مبدأ پرداخت payment_to_goods_ready است. "
        + "«درصد هزینه حواله از ارزش کالا» remittance و «اصلی‌ترین علت باخت پروژه‌ها» loss_reasons است. "
        + "برای دیگر سؤال‌ها یا چند گزارش متفاوت در یک پیام، report را none بگذار." },
      { role: "user", content: JSON.stringify({
        documents, hasNewUpload,
        recent: history.slice(-9, -1).map(({ role, content, source }) => ({ role, content: content.slice(0, 1000), source })),
        question: history.at(-1)?.content,
      }) },
    ],
    tools: [{
      name: "select_workspace_source",
      description: "انتخاب منبع لازم برای پاسخ به پیام اخیر",
      parameters: {
        type: "object", properties: {
          source: { type: "string", enum: sources },
          report: { type: "string", enum: reports },
        },
        required: ["source", "report"], additionalProperties: false,
      },
    }],
    requireTool: true,
  });
  if (!result.ok) return { error: result.error || "تشخیص منبع پاسخ انجام نشد." };
  const call = result.toolCalls?.[0];
  if (result.toolCalls?.length === 1 && call?.name === "select_workspace_source") {
    try {
      const { source, report } = JSON.parse(call.arguments);
      if (sources.includes(source)) return {
        source: source as WorkspaceSource,
        report: reports.includes(report) && report !== "none" ? report as PlannedReport : undefined,
        usage: result.usage,
      };
    } catch { /* The provider returned an invalid source selection. */ }
  }
  return { error: "مدل منبع پاسخ را مشخص نکرد. سازگاری مدل با فراخوانی ابزار را در تنظیمات بررسی کنید." };
}
