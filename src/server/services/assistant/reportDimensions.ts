import type { Prisma } from "@prisma/client";
import { normalizePersianName } from "../../../utils/customerLabel";

type Definition = {
  label: string;
  description: string;
  projectField?: Prisma.ProjectScalarFieldEnum;
  customerField?: "industry" | "province" | "city" | "customerType";
  aliases?: readonly string[];
  projectContext?: boolean;
};

/** One catalogue for SQL, tool descriptions, semantic binding and report labels. */
export const REPORT_DIMENSIONS = {
  total: { label: "کل", description: "بدون تفکیک" },
  month: { label: "ماه", description: "ماه شمسیِ تاریخ مبنای گزارش",
    aliases: ["ماه", "ماهانه"], projectContext: true },
  customer: { label: "مشتری", description: "مشتری مرتبط با سند", projectField: "customerId",
    aliases: ["مشتری", "مشتریان"], projectContext: true },
  customer_industry: { label: "صنعت فعالیت مشتری", description: "صنعت ثبت‌شده در پروندهٔ مشتری مرتبط با پروژه",
    customerField: "industry", aliases: ["صنعت فعالیت", "صنعت مشتری", "صنعت مشتریان", "صنعت", "صنعتی", "صنایع", "صنایعی",
      "حوزه فعالیت", "حوزه های فعالیت"], projectContext: true },
  customer_province: { label: "استان مشتری", description: "استان ثبت‌شده در پروندهٔ مشتری مرتبط با پروژه",
    customerField: "province", aliases: ["استان مشتری", "استان مشتریان", "استان", "استانی", "استان هایی"], projectContext: true },
  customer_city: { label: "شهر مشتری", description: "شهر ثبت‌شده در پروندهٔ مشتری مرتبط با پروژه",
    customerField: "city", aliases: ["شهر مشتری", "شهر مشتریان", "شهر", "شهری", "شهرهایی", "شهر هایی"], projectContext: true },
  customer_type: { label: "نوع مشتری", description: "حقیقی یا حقوقی در پروندهٔ مشتری مرتبط با پروژه",
    customerField: "customerType", aliases: ["نوع مشتری", "نوع مشتریان"], projectContext: true },
  owner: { label: "مسئول پروژه", description: "مالک یا مسئول ثبت‌شدهٔ پروژه", projectField: "ownerUserId",
    aliases: ["مسئول پروژه", "مالک پروژه"] },
  channel: { label: "کانال بازاریابی", description: "منبع جذب یا نحوهٔ آشنایی مشتری با شرکت",
    projectField: "marketingChannel", aliases: ["کانال بازاریابی", "کانال جذب", "منبع جذب", "مسیر جذب", "نحوه آشنایی", "روش آشنایی"] },
  communication_method: { label: "روش ارتباط اصلی", description: "راه تماس با مشتریِ پروژه مانند تلفن، ایمیل و جلسه",
    projectField: "communicationMethod", aliases: ["مسیر ارتباطی", "مسیرهای ارتباطی", "مسیر ارتباط", "روش ارتباط", "روش ارتباطی",
      "روش های ارتباط", "شیوه ارتباط", "راه ارتباطی", "کانال ارتباطی", "کانال ارتباط", "روش تماس", "نحوه ارتباط"] },
  campaign: { label: "کمپین تبلیغاتی", description: "کمپین منتسب به پروژه", projectField: "adCampaignId",
    aliases: ["کمپین تبلیغاتی", "کمپین بازاریابی"] },
  status: { label: "وضعیت پروژه", description: "نتیجهٔ تجاری پروژه مانند باخته یا برنده", projectField: "status",
    aliases: ["وضعیت", "وضعیت پروژه"], projectContext: true },
  stage: { label: "مرحلهٔ پروژه", description: "مرحلهٔ اجرای پروژه مانند بررسی فنی یا تحویل", projectField: "stage",
    aliases: ["مرحله", "مرحله پروژه", "مرحله کار", "مرحله اجرایی"], projectContext: true },
  sales_expert: { label: "کارشناس فروش", description: "نام کارشناس فروش انتخاب‌شده در پروژه", projectField: "salesExpert",
    aliases: ["کارشناس فروش", "کارشناسان فروش"] },
  lead_quality: { label: "کیفیت لید", description: "کیفیت سرنخ ثبت‌شده در پروژه", projectField: "leadQuality",
    aliases: ["کیفیت لید", "کیفیت سرنخ"] },
} as const satisfies Record<string, Definition>;

export type MetricGroup = keyof typeof REPORT_DIMENSIONS;
export const metricGroups = Object.keys(REPORT_DIMENSIONS) as MetricGroup[];
export const reportDimension = (key: MetricGroup): Definition => REPORT_DIMENSIONS[key];
export const customerAttributeGroups = metricGroups.filter(key => !!reportDimension(key).customerField);
export const projectGroups = metricGroups.filter(key => key === "total" || key === "month" ||
  !!reportDimension(key).projectField || !!reportDimension(key).customerField);
export const metricDimensionGuide = metricGroups.map(key => {
  const { label, description, aliases } = reportDimension(key);
  return `${key} = ${label} (${description}${aliases ? "، عبارت‌ها: " + aliases.join("، ") : ""})`;
}).join("؛ ");

const normalized = (text: string) => normalizePersianName(text)
  .replace(/[\u064B-\u065F\u0670]/g, "")
  .replace(/ۀ/g, "ه")
  .replace(/[^\p{L}\p{N}]+/gu, " ")
  .trim();
const ranking = /پرتکرار|پر تکرار|رایج|متداول|بیشترین|کمترین|کم تکرار|بیشتر از همه|کمتر از همه/;
const aggregation = /توزیع|تفکیک|گروه بندی|بر اساس|به ازای/;
const otherScope = /سفارش خارجی|سفارش خرید|خدمات پس از فروش|مرسوله|تراکنش|صورتجلسه|پشتیبانی فنی|مدت زمان|میانگین زمان|طول کش|گلوگاه/;
const nonCount = /نرخ|درصد|سود|فروش قطعی|مبلغ|هزینه|ارزش|مدت|میانگین|زمان|پیش فاکتور|محصول|تجهیز|رکورد انبار|باخت|برد|برنده|باخته|ارسال|پیگیری/;

export type ProjectBreakdown = {
  groups: MetricGroup[]; order?: "highest" | "lowest"; simpleCount: boolean; crossed: boolean;
  metric?: "requesting_customers";
};

export function projectBreakdown(question: string): ProjectBreakdown | undefined {
  const phrase = normalized(question);
  const projectCount = /تعداد (?:درخواست|پروژه)/.test(phrase);
  const requesters = !projectCount && !nonCount.test(phrase) &&
    /(?:^| )(?:مشتری\p{L}*(?: ها(?:یی)?)? (?:که(?: [\p{L}\p{N}]+){0,5} (?:درخواست|پروژه)|(?:دارای|با) (?:درخواست|پروژه))|درخواست (?:دهندگان|کنندگان))(?: |$)/u.test(phrase);
  if ((!ranking.test(phrase) && !aggregation.test(phrase) && !requesters) || otherScope.test(phrase)) return;
  const padded = ` ${phrase} `;
  const projectContext = requesters || projectCount || /پروژه|فرصت|درخواست های ثبت شده/.test(phrase) || metricGroups.some(key => {
    const field = reportDimension(key);
    return !field.projectContext && field.aliases?.some(alias => padded.includes(` ${normalized(alias)} `));
  });
  const groups = metricGroups.flatMap(key => {
    const { aliases, projectContext: needsProject, customerField } = reportDimension(key);
    if (needsProject && !projectContext) return [];
    const positions = aliases?.flatMap(alias => {
      const index = padded.indexOf(` ${normalized(alias)} `);
      if (index < 0) return [];
      const before = padded.slice(0, index).trim();
      // "با وضعیتِ باخته" and "در کانالِ وب‌سایت" name constraints.
      // "به تفکیک وضعیت" names a column of the result.
      if (/(?:^| )(?:با|در|از|برای)(?: مقدار| فیلتر)?$/.test(before)) return [];
      const nearGrouping = /(?:پرتکرارترین|بیشترین|کمترین|به تفکیک|بر اساس|به ازای|توزیع|کدام|کدوم|هر)$/.test(before)
        || (!!customerField && /(?:^| )چه$/.test(before));
      if (needsProject && !nearGrouping && !(before.endsWith(" و") && (aggregation.test(before) || ranking.test(before)))) return [];
      return [index];
    }) ?? [];
    return positions.length ? [{ key, position: Math.min(...positions) }] : [];
  }).sort((a, b) => a.position - b.position).map(match => match.key);
  if (!groups.length) return;
  // A fallback without planner filters is safe only for a plain, unbounded
  // frequency question. Remaining words may be a customer, a date or a filter.
  let remainder = phrase;
  for (const group of groups) {
    for (const term of [...(reportDimension(group).aliases ?? [])].sort((a, b) => b.length - a.length)) {
      remainder = remainder.replaceAll(normalized(term), " ");
    }
  }
  const fillers = new Set("و بر اساس به تفکیک تعداد پروژه پروژه ها های پروژههای چه کدام کدوم چیست چی چیه چطور بود بوده بودن بودند است هست هستند چند چقدر اند بودهاند بیشترین کمترین پرتکرارترین رایجترین پر تکرار تکرارترین ترین رایج متداولترین اصلی مشتری مشتریها مشتریان مشتریانی مشتریهایی که درخواست دادن دادند داده دارند دارن دارای دهندگان کنندگان ثبت شده ثبتشده همه کل گزارش آمار توزیع از بین ما کدامیک ببین بگو رو را".split(" "));
  if (requesters) fillers.add("با");
  const crossed = groups.length > 1 && / هر /.test(padded);
  const simpleCount = !crossed && !nonCount.test(phrase) && remainder.split(/\s+/).every(word => !word || fillers.has(word));
  return { groups, simpleCount, crossed,
    metric: requesters && groups.every(key => !!reportDimension(key).customerField) ? "requesting_customers" : undefined,
    order: /کمترین|کم تکرار|کمتر از همه/.test(phrase) ? "lowest" : ranking.test(phrase) ? "highest" : undefined };
}

export function bindProjectBreakdown(args: Record<string, unknown>, intent: ProjectBreakdown | undefined) {
  if (!intent) return args;
  return { ...args, ...(intent.metric ? { metric: intent.metric } : {}), groupBy: intent.groups[0], additionalGroups: intent.groups.slice(1),
    ...(intent.order ? { order: intent.order } : {}) };
}
