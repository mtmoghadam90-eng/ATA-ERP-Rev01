import type { ChatToolDefinition } from './provider';

const DATA_DOMAINS = {
  projects: { title: 'جست‌وجو، جزئیات و تاریخچهٔ پروژه', tools: ['search_projects', 'get_project', 'project_timeline'] },
  sales: { title: 'جزئیات مشتری، پیش‌فاکتور و پیگیری فروش', tools: ['get_customer', 'search_proformas', 'get_proforma', 'sales_follow_up_queue', 'project_follow_ups'] },
  finance: { title: 'سود پروژه، دریافت و پرداخت', tools: ['project_finance', 'project_profit', 'search_transactions'] },
  inventory: { title: 'کاتالوگ و موجودی کالا', tools: ['search_products', 'low_stock_products'] },
  purchasing: { title: 'سفارش‌های خرید و جزئیات آن‌ها', tools: ['search_purchase_orders', 'get_purchase_order'] },
  work: { title: 'وظایف، ارجاع‌ها و جزئیات فعالیت‌ها', tools: ['search_tasks', 'search_referrals', 'recent_activities'] },
  advice: { title: 'خلاصهٔ جاری داشبورد، گلوگاه، کارهای عقب‌افتاده و پیشنهاد برای مشتری', tools: ['dashboard_summary', 'business_health_check', 'process_bottlenecks', 'customer_opportunities'] },
};

export const initialReadTools = [
  'project_history', 'management_metrics', 'process_durations', 'project_loss_reasons', 'product_demand', 'activity_stats',
  'follow_up_summary', 'search_customers', 'purchase_cost_analysis', 'related_erp_records',
];

export const clarifyQuestionTool: ChatToolDefinition = {
  name: "clarify_erp_question",
  description: "اگر معیار، بازه یا دامنهٔ مهمی مبهم است سؤال متمرکز بپرس. اگر هیچ منبعی شاخص خواسته‌شده را اندازه نمی‌گیرد، unsupported را انتخاب کن. برای سلام یا درخواست معرفی دستیار، help را انتخاب کن.",
  parameters: {
    type: "object", additionalProperties: false, required: ["reason"],
    properties: {
      reason: { type: "string", enum: ["metric", "period", "scope", "unsupported", "help"] },
      question: { type: "string", description: "برای ابهام، یک سؤال کوتاه فارسی فقط دربارهٔ انتخابی که نتیجه را عوض می‌کند." },
    },
  },
};

export const requestDataTool: ChatToolDefinition = {
  name: 'request_erp_data',
  description: 'برای پیدا کردن رکورد، پیشنهاد مبتنی بر داده یا آماده‌کردن اقدام، حوزه‌های لازم را درخواست کن. برای شاخص مدیریتی از ابزار گزارش استفاده کن. '
    + Object.entries(DATA_DOMAINS).map(([domain, group]) => `${domain} (${group.title})`).join('، '),
  parameters: {
    type: 'object', additionalProperties: false, required: ['domains', 'purpose'],
    properties: {
      domains: { type: 'array', minItems: 1, maxItems: 3, uniqueItems: true, items: { type: 'string', enum: Object.keys(DATA_DOMAINS) } },
      purpose: { type: 'string', enum: ['record_lookup', 'business_advice', 'prepare_action'] },
    },
  },
};

export function requestedReadTools(domains: unknown): string[] | null {
  if (!Array.isArray(domains) || domains.length === 0 || domains.length > 3 || domains.some(
    (domain) => typeof domain !== 'string' || !Object.hasOwn(DATA_DOMAINS, domain),
  )) return null;
  return [...new Set(domains.flatMap((domain) => DATA_DOMAINS[domain as keyof typeof DATA_DOMAINS].tools))];
}
