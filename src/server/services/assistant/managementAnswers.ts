import { DEMAND_GROUPING_LABELS } from "../../../utils/demandAnalysis";
import type { DemandReport } from "../demandService";
import type { projectLossReport } from "../projectLossReport";
import type { followUpSummary } from "../followUpService";
import { MANAGEMENT_METRICS, type MetricReport, type MetricRow } from "./managementMetrics";
import type { readRelatedRecords } from "./relatedRecords";
import type { purchaseCostReport } from "./purchaseReports";
import type { ChatToolDefinition } from "./provider";
import { reportDimension, type MetricGroup } from "./reportDimensions";

const number = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
const n = (value: number) => number.format(value);
const text = (value: string) => value.replace(/\s+/g, " ").replace(/[\\`*_\[\]<>|~&]/g, "\\$&");
const period = (from: string | null, to: string | null) =>
  from && to ? `از ${from} تا ${to}` : from ? `از ${from} به بعد` : to ? `تا ${to}` : "همهٔ تاریخ‌ها";

function table(columns: string[], rows: (string | number)[][]) {
  return [
    `| ${columns.map(text).join(" | ")} |`,
    `| ${columns.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((cell) => typeof cell === "number" ? n(cell) : text(cell)).join(" | ")} |`),
  ].join("\n");
}

const recordLists: Record<string, { label: string; fields: string[] }> = {
  search_projects: { label: "پروژه‌ها", fields: ["code", "name", "status"] },
  search_customers: { label: "مشتریان", fields: ["code", "companyName", "firstName", "lastName"] },
  search_proformas: { label: "پیش‌فاکتورها", fields: ["proformaNumber", "issueDateJalali", "outcomeStatus", "status"] },
  search_products: { label: "کالاها", fields: ["code", "displayName"] },
  search_purchase_orders: { label: "سفارش‌های خرید", fields: ["orderNumber", "status", "orderDateJalali"] },
  search_transactions: { label: "دریافت‌ها و پرداخت‌ها", fields: ["transactionNumber", "type", "dateJalali", "description"] },
  search_tasks: { label: "وظایف", fields: ["title", "status", "assignedToName"] },
  search_referrals: { label: "ارجاع‌ها", fields: ["title", "status", "assignedToName"] },
  sales_follow_up_queue: { label: "صف پیگیری فروش", fields: ["proformaNumber", "customerName", "health"] },
};

export function formatRecordPage(tool: string, value: unknown): string | null {
  if (!value || typeof value !== "object" || !("rows" in value) || !Array.isArray(value.rows)
    || !("total" in value) || typeof value.total !== "number" || !Object.hasOwn(recordLists, tool)) return null;
  const { label, fields } = recordLists[tool];
  const rows = value.rows.slice(0, 10).map((row: Record<string, unknown>) =>
    [...new Set(fields.map((field) => row?.[field]).filter((cell): cell is string => typeof cell === "string" && !!cell.trim()))]
      .map((cell) => text(cell.slice(0, 160))).join(" · "),
  ).filter(Boolean);
  return [
    `**نتایج جست‌وجوی ${label}**`,
    value.total ? `${n(value.total)} رکورد با فیلتر جست‌وجو مطابقت دارد.` : "رکوردی مطابق جست‌وجو پیدا نشد.",
    rows.length ? rows.map((row) => `- ${row}`).join("\n") : "",
    value.total > rows.length ? `${n(rows.length)} نتیجه از صفحهٔ دریافت‌شده نمایش داده شد.` : "",
  ].filter(Boolean).join("\n\n");
}

export function formatMetricReport(report: MetricReport, args: Record<string, unknown>): string {
  const def = MANAGEMENT_METRICS[report.metric];
  const value = (amount: number | null, delta = false) => {
    if (amount === null) return "قابل محاسبه نیست";
    const suffix = def.unit === "percent" ? delta ? " واحد درصد" : "٪" : def.unit === "rial" ? " ریال" : "";
    return n(amount) + suffix;
  };
  const show = (row: MetricRow) => [row.label, value(row.value), row.sample, row.gap ?? "—"];
  const scope = `مبنای محاسبه، ${def.basis} است. بازهٔ گزارش ${period(report.period.from, report.period.to)} است.`
    + (report.customer ? ` گزارش به مشتری «${text(report.customer)}» محدود است.` : "");
  const sortRows = (rows: MetricRow[], key: MetricGroup) => [...rows].sort((a, b) => {
    if (a.unclassified !== b.unclassified) return Number(!!a.unclassified) - Number(!!b.unclassified);
    if (!args.order && (key === "month" || key === "status")) return a.label.localeCompare(b.label, "fa");
    if (a.value === null) return b.value === null ? a.label.localeCompare(b.label, "fa") : 1;
    if (b.value === null) return -1;
    return (args.order === "lowest" ? a.value - b.value : b.value - a.value) || a.label.localeCompare(b.label, "fa");
  });
  const limit = typeof args.limit === "number" ? args.limit : 10;
  const comparisonRows = report.comparison ? [
    { ...report.total, label: period(report.period.from, report.period.to) },
    { ...report.comparison.total, label: period(report.comparison.period.from, report.comparison.period.to) },
  ] : null;
  const columns = ["بازه یا گروه", "مقدار", "تعداد در مبنا", "دادهٔ ناقص"];
  const breakdown = (key: MetricGroup, rows: MetricRow[]) => {
    const label = reportDimension(key).label;
    const ranked = sortRows(rows, key);
    const displayed = ranked.slice(0, limit);
    const first = ranked.find(row => !row.unclassified && row.value !== null);
    const winners = first ? ranked.filter(row => row.value === first.value && !row.unclassified) : [];
    const rankNote = first && args.order
      ? `**${args.order === "lowest" ? "کمترین" : "بیشترین"} ${def.label} در این تفکیک** · ${winners.slice(0, 5).map(row => text(row.label)).join("، ")}${winners.length > 5 ? ` و ${n(winners.length - 5)} گروه هم‌رتبهٔ دیگر` : ""} با ${value(first.value)}.`
      : "";
    return [
      key !== "total" ? `**به تفکیک ${label}**` : "",
      rankNote,
      table([key === "total" ? columns[0] : label, ...columns.slice(1)], [report.total, ...displayed].map(show)),
      ranked.length > displayed.length ? `${n(displayed.length)} گروه از ${n(ranked.length)} گروه نمایش داده شد. ردیف کل شامل همهٔ گروه‌هاست.` : "",
      ranked.some(row => row.unclassified) ? "مقادیر ثبت‌نشده در کل آمده‌اند و در رتبه‌بندی لحاظ نشده‌اند." : "",
      key === "channel" || key === "communication_method"
        ? "مقدار ثبت‌شده در پروندهٔ پروژه ملاک است. مقادیر پیش‌فرض ثبت‌شده هم شمرده می‌شوند." : "",
    ].filter(Boolean).join("\n\n");
  };
  return [
    `**${def.label}**`,
    scope,
    comparisonRows ? table(columns, comparisonRows.map(show)) : breakdown(report.groupBy, report.rows),
    ...(report.breakdowns ?? []).map(section => breakdown(section.groupBy, section.rows)),
    report.comparison ? (report.comparison.difference === null ? "تفاوت دو دوره از داده‌های موجود قابل محاسبه نیست."
      : `تفاوت دورهٔ اول با دورهٔ دوم **${value(report.comparison.difference, true)}** است.`) : "",
    report.comparison?.relativePercent != null ? `درصد تغییر نسبت به دورهٔ دوم **${n(report.comparison.relativePercent)}٪** است.` : "",
    report.total.gap ? "مقادیر مالی بر اساس بخش قابل محاسبهٔ داده‌ها هستند." : "",
  ].filter(Boolean).join("\n\n");
}

type LossReasons = Exclude<Awaited<ReturnType<typeof projectLossReport>>, { error: string }> & {
  distinctReasons: number;
  customer?: string;
};

export function formatLossReasons(report: LossReasons): string {
  const scope = `بازهٔ گزارش ${period(report.from, report.to)} است.` +
    (report.customer ? ` گزارش به مشتری «${text(report.customer)}» محدود است.` : "");
  if (!report.totalProjects) return `در این گزارش پروژه‌ای با وضعیت «باخته» وجود ندارد. ${scope}`;
  const leader = report.reasons[0];
  if (!leader) return `برای هیچ‌یک از **${n(report.totalProjects)} پروژهٔ باخته** دلیلی در گزارش پیدا نشد. ${scope}`;
  const tied = report.reasons.filter(row => row.count === leader.count);
  const headline = tied.length > 1
    ? `دلایل صدر جدول با **${n(leader.count)} پروژه** برای هر دلیل، ${tied.map(row => `**«${text(row.reason)}»**`).join("، ")} هستند.`
    : `پرتکرارترین دلیل باخت **«${text(leader.reason)}»** بوده، با **${n(leader.count)} پروژه** (${n(leader.share)}٪).`;
  return [
    headline,
    `گزارش **${n(report.totalProjects)} پروژهٔ باخته** را در بر می‌گیرد. ${scope}`,
    table(["دلیل باخت", "تعداد پروژه", "سهم از کل"], report.reasons.map((row) => [row.reason, row.count, `${n(row.share)}٪`])),
    report.missingReasons ? `برای **${n(report.missingReasons)} پروژه** دلیلی در گزارش پیدا نشد.` : "",
    report.distinctReasons > report.reasons.length
      ? `جدول ${n(report.reasons.length)} دلیل اول از ${n(report.distinctReasons)} دلیل ثبت‌شده را نشان می‌دهد.` : "",
  ].filter(Boolean).join("\n\n");
}

export function formatRelatedRecords(report: Exclude<Awaited<ReturnType<typeof readRelatedRecords>>, { error: string }>): string {
  const scope = `مبنای شمارش هر ${report.unit} ثبت‌شده است. ${report.condition}.`
    + (report.from || report.to ? ` بازهٔ ${report.dateLabel} ${period(report.from, report.to)} است.` : "");
  const grouped = report.groupBy === "supplier" ? "تأمین‌کننده" : report.groupBy === "project" ? "پروژه" : "وضعیت";
  const leader = report.rows[0];
  const headline = leader && report.groupBy === "supplier" && report.page === 1 && report.order === "desc"
    ? `بیشترین تعداد **${n(leader.count)} ${report.unit}** است. ${report.rows.filter(row => row.count === leader.count).map(row => `**${text(row.label)}**`).join("، ")}${report.hasMore && report.rows.at(-1)?.count === leader.count ? " و احتمالاً ردیف‌های هم‌رتبه در صفحهٔ بعد" : ""}.`
    : "";
  return [
    `**${report.label}**`, headline,
    report.total ? `**${n(report.total)} ${report.unit}**`
      + (report.groupTotal === undefined ? "" : ` برای **${n(report.groupTotal)} ${grouped}**`) + " در محدودهٔ گزارش ثبت شده است."
      : "در این محدوده پرونده یا استعلامی ثبت نشده است.",
    scope,
    report.rows.length ? table([grouped, `تعداد ${report.unit}`], report.rows.map(row =>
      [row.code ? `${row.code} · ${row.label}` : row.label, row.count])) : "",
    report.hasMore ? `صفحهٔ ${n(report.page)} نمایش داده شده است. برای ادامه، «صفحهٔ بعد» را بپرسید.` : "",
  ].filter(Boolean).join("\n\n");
}

export function formatPurchaseCosts(report: Exclude<Awaited<ReturnType<typeof purchaseCostReport>>, { error: string }>): string {
  const primary = report.components.length === 1 ? report.components[0] : undefined;
  const share = (value: number | null) => value === null ? "—" : `${n(value)}٪`;
  const figures = (row: typeof report.components[number]) => [
    share(row.averagePercent), share(row.weightedPercent), row.samples ? `${n(row.totalRial)} ریال` : "—", row.samples, row.missing, row.invalid,
  ];
  const columns = ["میانگین درصد سفارش‌ها", "درصد وزنی", "مبلغ در نمونهٔ محاسبه", "تعداد نمونه", "صفر یا ثبت‌نشده", "دادهٔ نامعتبر"];
  const dimension = report.groupBy === "supplier" ? "تأمین‌کننده" : report.groupBy === "project" ? "پروژه" : "ارز سفارش";
  return [
    `**${primary?.label ?? "ترکیب هزینه‌های سفارش خرید خارجی"}**`,
    primary && primary.averagePercent !== null
      ? `میانگین نسبت در هر سفارش **${share(primary.averagePercent)}** و نسبت مجموع مبالغ به مجموع مبنا **${share(primary.weightedPercent)}** است.`
      : primary ? "در این بازه نمونهٔ دارای مبلغ و مبنای قابل محاسبه پیدا نشد." : "",
    `مبنای درصد **${report.basisLabel}** است. ${n(report.scanned)} سفارش بر اساس ${report.dateLabel} ${period(report.from, report.to)} بررسی شد.`
      + (report.projectCode ? ` پروژهٔ «${text(report.projectCode)}».` : "")
      + (report.supplierName ? ` تأمین‌کنندهٔ «${text(report.supplierName)}».` : ""),
    table(["جزء هزینه", ...columns], report.components.map(row => [row.label, ...figures(row)])),
    report.groups.length ? table([dimension, "جزء هزینه", ...columns], report.groups.flatMap(group =>
      group.components.map(row => [group.label, row.label, ...figures(row)]))) : "",
    report.groupCount > report.groups.length ? `${n(report.groups.length)} گروه از ${n(report.groupCount)} گروه نمایش داده شده است.` : "",
    "ارزش کالا و حواله با نرخ ثبت‌شدهٔ سفارش، حمل با نرخ حمل و ترخیص با مبلغ ریالی ثبت‌شده محاسبه شده‌اند. "
      + "برای هر جزء، سفارش دارای مبلغ صفر یا ثبت‌نشده در میانگین آن جزء وارد نمی‌شود. بهای تمام‌شده بر اساس اجزای ثبت‌شده است.",
  ].filter(Boolean).join("\n\n");
}

export function formatDemand(report: DemandReport, args: Record<string, unknown>): string {
  if (report.truncated) return "حجم دادهٔ تقاضا از ظرفیت پردازش گزارش بیشتر بود. برای رتبه‌بندی معتبر، بازه یا دسته‌بندی را دقیق‌تر مشخص کنید.";
  const criteria = args.rankBy === "quantity" ? "تعداد واحد" : args.rankBy === "lines" ? "تعداد ردیف"
    : args.rankBy === "parties" ? "تعداد مشتری یا تأمین‌کننده" : "تعداد سند";
  return [
    report.grouping === "CATEGORY" ? "**تقاضا به تفکیک دستهٔ تجهیزات**" : "**تقاضای کالا**",
    report.grouping === "CATEGORY" && report.rows.length ? `صدر جدول **${text(report.rows[0].label)}** است.` : "",
    text(report.measured),
    `جدول از ${args.order === "lowest" ? "کمترین" : "بیشترین"} ${criteria} مرتب شده است.`,
    report.rows.length ? table(
      [DEMAND_GROUPING_LABELS[report.grouping], "تعداد سند", "تعداد ردیف", "تعداد واحد", "تعداد مشتری یا تأمین‌کننده"],
      report.rows.map((row) => [row.label, row.requests, row.lines, row.quantity, row.parties]),
    ) : "رکوردی مطابق این محدوده پیدا نشد.",
    `گزارش از ${n(report.totals.documents)} سند تهیه شده و ${n(report.rows.length)} گروه از ${n(report.totals.groups)} گروه را نشان می‌دهد.`,
  ].join("\n\n");
}

export function formatActivityTime(report: {
  range: { from: string | null; to: string };
  stagesInRange: number;
  completedStagesMeasured: number;
  overallAverageDays: number | null;
  byCategory: { category: string; completedCount: number; averageDays: number; medianDays: number }[];
  note: string;
}): string {
  const rows = report.byCategory.slice(0, 20);
  return [
    "**زمان انجام دسته‌بندی‌های فعالیت**",
    `تاریخ شروع مراحل در بازهٔ ${period(report.range.from, report.range.to)} بررسی شد. ${report.note}`,
    `زمان ${n(report.completedStagesMeasured)} مرحله از ${n(report.stagesInRange)} مرحله قابل محاسبه بود.`,
    report.overallAverageDays === null ? "در این بازه میانگین قابل محاسبه نیست." : `میانگین کل **${n(report.overallAverageDays)} روز** است.`,
    rows.length ? table(["دسته‌بندی", "تعداد", "میانگین (روز)", "میانه (روز)"], rows.map((row) =>
      [row.category, row.completedCount, row.averageDays, row.medianDays])) : "",
    report.byCategory.length > rows.length ? `${n(rows.length)} دسته‌بندی از ${n(report.byCategory.length)} دسته‌بندی نمایش داده شد.` : "",
  ].filter(Boolean).join("\n\n");
}

export function formatFollowUpSummary(report: Awaited<ReturnType<typeof followUpSummary>> & { asOf: string }): string {
  return [
    "**وضعیت فعلی پیگیری فروش**",
    `ثبت‌شده تا ${report.asOf}. تعداد کارهای پیگیری جدا از تعداد پیش‌فاکتورهاست.`,
    table(["شاخص", "تعداد"], [
      ["پیش‌فاکتورهای در حال پیگیری", report.openTotal],
      ["پیش‌فاکتورهای بدون اقدام بعدی", report.openWithoutNextAction],
      ["پیش‌فاکتورهای باز قدیمی‌تر از دو هفته", report.olderThan14Days],
      ["پیش‌فاکتورهای موکول‌شده", report.deferred],
      ["پیش‌فاکتورهای بی‌پاسخ", report.noResponse],
      ["کارهای پیگیری سررسید امروز", report.dueToday],
      ["کارهای پیگیری عقب‌افتاده", report.overdue],
    ]),
  ].join("\n\n");
}

/** Validate the report schema before a badly interpreted filter reaches ERP. */
export function reportArgsError(def: ChatToolDefinition, args: Record<string, unknown>): string | null {
  type Field = { type?: string; enum?: unknown[]; minimum?: number; maximum?: number; minItems?: number; maxItems?: number; items?: Field };
  const fields = def.parameters.properties as Record<string, Field>;
  const required = def.parameters.required as string[];
  for (const key of required) {
    if (!Object.hasOwn(args, key)) return `پارامتر ${key} برای این گزارش لازم است.`;
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(fields, key)) return "یکی از فیلترهای درخواست‌شده در این گزارش پشتیبانی نمی‌شود.";
    const { type, enum: allowed, minimum, maximum, minItems, maxItems, items } = fields[key];
    const valid = type === "integer" || type === "number"
      ? typeof value === "number" && Number.isFinite(value) && (type !== "integer" || Number.isSafeInteger(value)) &&
        (minimum === undefined || value >= minimum) && (maximum === undefined || value <= maximum)
      : type === "array"
        ? Array.isArray(value) && value.length >= (minItems ?? 0) && value.length <= (maxItems ?? Infinity)
          && (!items || value.every(entry => (!items.type || typeof entry === items.type) && (!items.enum || items.enum.includes(entry))))
        : typeof value === type && (typeof value !== "string" || !!value.trim());
    if (!valid || (allowed && !allowed.includes(value))) return `مقدار پارامتر ${key} برای این گزارش معتبر نیست.`;
  }
  return null;
}
