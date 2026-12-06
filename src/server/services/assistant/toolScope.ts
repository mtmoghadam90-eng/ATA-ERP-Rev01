import type { ChatToolDefinition } from './provider';

const DATA_DOMAINS = {
  projects: { title: 'جست‌وجو، جزئیات و تاریخچهٔ پروژه', tools: ['search_projects', 'get_project', 'project_timeline'] },
  sales: { title: 'مشتری، پیش‌فاکتور، تقاضای کالا و پیگیری فروش', tools: ['get_customer', 'search_proformas', 'get_proforma', 'product_demand', 'sales_follow_up_queue', 'follow_up_summary', 'project_follow_ups'] },
  finance: { title: 'سود پروژه، دریافت و پرداخت', tools: ['project_finance', 'project_profit', 'search_transactions'] },
  inventory: { title: 'کاتالوگ و موجودی کالا', tools: ['search_products', 'low_stock_products'] },
  purchasing: { title: 'سفارش‌های خرید و جزئیات آن‌ها', tools: ['search_purchase_orders', 'get_purchase_order'] },
  work: { title: 'وظایف، ارجاع‌ها و آمار فعالیت‌ها', tools: ['search_tasks', 'activity_stats', 'search_referrals', 'recent_activities'] },
  advice: { title: 'گلوگاه، کارهای عقب‌افتاده و پیشنهاد برای مشتری', tools: ['business_health_check', 'process_bottlenecks', 'customer_opportunities'] },
};

export const initialReadTools = ['dashboard_summary', 'process_durations', 'project_loss_reasons', 'search_customers'];

export const requestDataTool: ChatToolDefinition = {
  name: 'request_erp_data',
  description: 'برای یک سؤال دربارهٔ داده‌های ERP، حوزه‌های لازم را درخواست کن. در مرحلهٔ بعد ابزارهای متناسب فعال می‌شوند. '
    + Object.entries(DATA_DOMAINS).map(([domain, group]) => `${domain} (${group.title})`).join('، '),
  parameters: {
    type: 'object', additionalProperties: false, required: ['domains'],
    properties: {
      domains: { type: 'array', minItems: 1, maxItems: 3, uniqueItems: true, items: { type: 'string', enum: Object.keys(DATA_DOMAINS) } },
    },
  },
};

export function requestedReadTools(domains: unknown): string[] | null {
  if (!Array.isArray(domains) || domains.length === 0 || domains.length > 3 || domains.some(
    (domain) => typeof domain !== 'string' || !Object.hasOwn(DATA_DOMAINS, domain),
  )) return null;
  return [...new Set(domains.flatMap((domain) => DATA_DOMAINS[domain as keyof typeof DATA_DOMAINS].tools))];
}
