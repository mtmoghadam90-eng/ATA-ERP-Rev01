import type { Prisma } from "@prisma/client";
import { canSeeCosts, hasPermission, type AuthUser } from "../../auth";
import { getDb } from "../../db";
import { dateToJalali, jalaliToDate, normalizeJalali, toAsciiDigits } from "../../dates";
import { ITEM_WON, isWonStatus, notTechnical } from "../../proformaStatus";
import { SALE_SELECT, buildCostLookup, grossProfitOf, saleDateOf, saleRevenueRial, type SaleRow } from "../customerValueService";
import { visibilityClause as projectVisibility } from "../projectService";
import { visibilityClause as proformaVisibility } from "../proformaService";
import { customerAttributeGroups, projectGroups, reportDimension, type MetricGroup } from "./reportDimensions";

const PROJECT_GROUPS = projectGroups;
const rateGroups = PROJECT_GROUPS.filter(group => group !== "status");
const SALES_GROUPS = ["total", "month", "customer"] as const;

export const MANAGEMENT_METRICS = {
  requesting_customers: { label: "مشتریان دارای درخواست ثبت‌شده", basis: "تاریخ ثبت پروژه، هر مشتری دارای حداقل یک پروژه در بازه یک‌بار شمرده می‌شود",
    groups: ["total", ...customerAttributeGroups], unit: "number" },
  project_registrations: { label: "تعداد پروژه‌های ثبت‌شده", basis: "تاریخ ثبت پروژه", groups: PROJECT_GROUPS, unit: "number" },
  project_wins: { label: "تعداد پروژه‌های برنده و نیمه‌برنده", basis: "تاریخ تأیید پروژه", groups: PROJECT_GROUPS, unit: "number" },
  project_losses: { label: "تعداد پروژه‌های باخته", basis: "تاریخ ثبت وضعیت باخته", groups: PROJECT_GROUPS, unit: "number" },
  project_conversion: { label: "نرخ تبدیل پروژه", basis: "تاریخ ثبت پروژه، برنده و نیمه‌برنده تقسیم بر همهٔ پروژه‌های همان بازه", groups: rateGroups, unit: "percent" },
  decided_win_rate: { label: "نرخ برد پروژه‌های تعیین‌تکلیف‌شده", basis: "تاریخ ثبت پروژه، برنده و نیمه‌برنده تقسیم بر مجموع برنده، نیمه‌برنده و باخته", groups: rateGroups, unit: "percent" },
  quote_issues: { label: "تعداد پیش‌فاکتورهای مالی صادرشده", basis: "تاریخ صدور سند مالی، هر نسخه یک سند", groups: SALES_GROUPS, unit: "number" },
  quote_sends: { label: "تعداد پیش‌فاکتورهای مالی ارسال‌شده", basis: "تاریخ ثبت ارسال به مشتری، هر نسخه یک سند", groups: SALES_GROUPS, unit: "number" },
  sales_revenue: { label: "فروش قبل از ارزش افزوده", basis: "ردیف‌های برندهٔ اسناد مالی، تاریخ تأیید پروژه یا در نبود آن تاریخ صدور سند", groups: SALES_GROUPS, unit: "rial" },
  gross_profit: { label: "سود ناخالص قبل از ارزش افزوده", basis: "ردیف‌های برندهٔ دارای بهای تمام‌شده، تاریخ تأیید پروژه یا در نبود آن تاریخ صدور سند", groups: SALES_GROUPS, unit: "rial" },
  gross_margin: { label: "حاشیهٔ سود ناخالص قبل از ارزش افزوده", basis: "سود تقسیم بر فروش ردیف‌های برندهٔ دارای بهای تمام‌شده، تاریخ تأیید پروژه یا در نبود آن تاریخ صدور سند", groups: SALES_GROUPS, unit: "percent" },
} as const;

export type Metric = keyof typeof MANAGEMENT_METRICS;
type Window = { from: string | null; to: string | null };
export interface MetricRow {
  label: string;
  value: number | null;
  sample: number;
  gap?: string;
  unclassified?: boolean;
}
type Measurement = { total: MetricRow; rows: MetricRow[] };
export type MetricReport = Measurement & {
  metric: Metric; groupBy: MetricGroup; period: Window; customer?: string;
  breakdowns?: { groupBy: MetricGroup; rows: MetricRow[] }[];
  comparison?: { period: Window; total: MetricRow; difference: number | null; relativePercent: number | null };
};

function readWindow(from: unknown, to: unknown): Window | null {
  const date = (raw: unknown) => {
    if (typeof raw !== "string" || !/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(toAsciiDigits(raw.trim()))) return null;
    const normalized = normalizeJalali(raw);
    return dateToJalali(jalaliToDate(normalized)) === normalized ? normalized : null;
  };
  const start = date(from);
  const end = date(to);
  if ((from !== undefined && !start) || (to !== undefined && !end) || (start && end && start > end)) return null;
  return { from: start, to: end };
}

const dateRange = (window: Window) => ({
  gte: jalaliToDate(window.from) ?? undefined, lte: jalaliToDate(window.to) ?? undefined,
});
const monthOf = (date: Date | null) => dateToJalali(date)?.slice(0, 7) ?? null;

async function labelsFor(group: MetricGroup, keys: string[], db: Prisma.TransactionClient) {
  if (!keys.length) return new Map<string, string>();
  // Key grouping preserves distinct customers with the same company name.
  if (group === "customer") {
    const rows = await db.customer.findMany({
      where: { id: { in: keys } }, select: { id: true, companyName: true, firstName: true, lastName: true },
    });
    return new Map(rows.map((row) => [row.id, row.companyName || [row.firstName, row.lastName].filter(Boolean).join(" ") || "مشتری"]));
  }
  if (group === "owner") {
    const rows = await db.user.findMany({ where: { id: { in: keys } }, select: { id: true, fullName: true } });
    return new Map(rows.map((row) => [row.id, row.fullName ?? "مسئول"]));
  }
  if (group === "campaign") {
    const rows = await db.adCampaign.findMany({ where: { id: { in: keys } }, select: { id: true, topic: true, code: true } });
    return new Map(rows.map((row) => [row.id, `${row.topic} (${row.code})`]));
  }
  return new Map<string, string>();
}

async function readProjects(
  metric: Metric, group: MetricGroup, period: Window, customerId: string | undefined, user: AuthUser, db: Prisma.TransactionClient,
): Promise<Measurement> {
  const loss = metric === "project_losses";
  const win = metric === "project_wins";
  const status = loss ? "باخته" : win ? { in: ["برنده (موفق)", "نیمه برنده"] } : undefined;
  const dateColumn = loss ? "statusChangedAtJalali" : win ? "winningDate" : "creationDate";
  const customerField = reportDimension(group).customerField;
  const dimension = customerField ? "customerId" : group === "month" ? dateColumn : reportDimension(group).projectField ?? "status";
  const where: Prisma.ProjectWhereInput = {
    ...projectVisibility(user), customerId, status,
    ...(period.from || period.to ? {
      [dateColumn]: loss ? { gte: period.from ?? undefined, lte: period.to ?? undefined } : dateRange(period),
    } : {}),
  };
  const raw = await db.project.groupBy({ by: [...new Set([dimension, "status" as const])], where, _count: { _all: true } });
  const customerValues = new Map<string, string>();
  if (customerField) {
    const ids = [...new Set(raw.map(row => row.customerId).filter((id): id is string => !!id))];
    for (let offset = 0; offset < ids.length; offset += 500) {
      const customers = await db.customer.findMany({
        where: { id: { in: ids.slice(offset, offset + 500) } },
        select: { id: true, industry: true, province: true, city: true, customerType: true },
      });
      for (const customer of customers) customerValues.set(customer.id, String(customer[customerField] ?? "").trim());
    }
  }
  const groups = new Map<string, { count: number; won: number; lost: number }>();
  const overall = { count: 0, won: 0, lost: 0 };
  for (const row of raw) {
    const date = row[dimension];
    const key = (customerField ? customerValues.get(String(date ?? "")) :
      group === "month" ? (typeof date === "string" ? date.slice(0, 7) : monthOf(date as Date | null))
      : String(date ?? "").trim()) || "";
    const bucket = groups.get(key) ?? { count: 0, won: 0, lost: 0 };
    for (const scope of [overall, bucket]) {
      scope.count += row._count._all;
      if (isWonStatus(row.status)) scope.won += row._count._all;
      if (row.status === "باخته") scope.lost += row._count._all;
    }
    groups.set(key, bucket);
  }
  const makeRow = (label: string, counts: typeof overall): MetricRow => {
    const rate = metric === "project_conversion" || metric === "decided_win_rate";
    const sample = metric === "decided_win_rate" ? counts.won + counts.lost : counts.count;
    return { label, sample, value: rate ? (sample ? counts.won / sample * 100 : null) : counts.count };
  };
  const names = await lookupNames(group, groups, db);
  return {
    total: makeRow("کل", overall),
    rows: group === "total" ? [] : [...groups].map(([key, row]) => ({
      ...makeRow(names.get(key) ?? (key || "ثبت‌نشده"), row), unclassified: !key,
    })),
  };
}

async function readRequestingCustomers(
  _metric: Metric, group: MetricGroup, period: Window, customerId: string | undefined, user: AuthUser, db: Prisma.TransactionClient,
): Promise<Measurement> {
  const where: Prisma.CustomerWhereInput = { id: customerId, projects: { some: {
    ...projectVisibility(user), ...(period.from || period.to ? { creationDate: dateRange(period) } : {}),
  } } };
  const field = reportDimension(group).customerField;
  const measure = (label: string, count: number): MetricRow => ({ label, value: count, sample: count });
  if (!field) return { total: measure("کل", await db.customer.count({ where })), rows: [] };
  // Start from Customer and use an existence condition on Project. Multiple
  // matching projects do not add more rows for the same customer.
  const raw = await db.customer.groupBy({ by: [field], where, _count: { _all: true } });
  const buckets = new Map<string, number>();
  let total = 0;
  for (const row of raw) {
    const value = String(row[field] ?? "").trim();
    buckets.set(value, (buckets.get(value) ?? 0) + row._count._all);
    total += row._count._all;
  }
  return { total: measure("کل", total), rows: [...buckets].map(([value, count]) => ({
    ...measure(value || "ثبت‌نشده", count), unclassified: !value,
  })) };
}

async function lookupNames(group: MetricGroup, groups: ReadonlyMap<string, unknown>, db: Prisma.TransactionClient) {
  if (group !== "customer" && group !== "owner" && group !== "campaign") return new Map<string, string>();
  const keys = [...groups.keys()].filter(Boolean);
  const names = new Map<string, string>();
  for (let start = 0; start < keys.length; start += 500) {
    for (const [id, name] of await labelsFor(group, keys.slice(start, start + 500), db)) names.set(id, name);
  }
  return names;
}

async function readQuotes(
  metric: Metric, group: MetricGroup, period: Window, customerId: string | undefined, user: AuthUser, db: Prisma.TransactionClient,
): Promise<Measurement> {
  const base = { ...notTechnical(), ...proformaVisibility(user), customerId };
  const dates = dateRange(period);
  const ranged = !!(period.from || period.to);
  if (metric === "quote_issues" || metric === "quote_sends") {
    const clock = metric === "quote_sends" ? "sentDate" : "issueDate";
    const where = { ...base, [clock]: { ...dates, ...(metric === "quote_sends" ? { not: null } : {}) } };
    const by = group === "month" ? clock : "customerId";
    const raw = await db.proforma.groupBy({ by: [by], where, _count: { _all: true } });
    const buckets = new Map<string, number>();
    let total = 0;
    for (const row of raw) {
      const key = group === "month" ? monthOf(row[clock]) ?? "" : row.customerId ?? "";
      buckets.set(key, (buckets.get(key) ?? 0) + row._count._all);
      total += row._count._all;
    }
    const names = await lookupNames(group, buckets, db);
    return {
      total: { label: "کل", value: total, sample: total },
      rows: group === "total" ? [] : [...buckets].map(([key, count]) => ({
        label: names.get(key) ?? (key || "ثبت‌نشده"), value: count, sample: count,
      })),
    };
  }

  const saleScope: Prisma.ProformaWhereInput = {
    ...base, isCancelled: false, items: { some: { status: ITEM_WON } },
    ...(ranged ? { OR: [
      { project: { winningDate: dates } },
      { project: { winningDate: null }, issueDate: dates },
      { projectId: null, issueDate: dates },
    ] } : {}),
  };
  const sales: SaleRow[] = [];
  const batchSize = 250;
  let afterId: string | undefined;
  // Read the full cohort, keeping Prisma's relation queries bounded per batch.
  for (;;) {
    const batch = await db.proforma.findMany({
      where: { ...saleScope, id: { gt: afterId } },
      orderBy: { id: "asc" }, take: batchSize, select: SALE_SELECT,
    });
    sales.push(...batch);
    if (batch.length < batchSize) break;
    afterId = batch[batch.length - 1].id;
  }
  const usesCost = metric !== "sales_revenue";
  const costs = usesCost ? await buildCostLookup(db, sales) : null;
  const buckets = new Map<string, typeof sales>();
  if (group !== "total") for (const sale of sales) {
    const key = group === "month" ? monthOf(saleDateOf(sale)) ?? "" : sale.customerId;
    const rows = buckets.get(key) ?? [];
    rows.push(sale);
    buckets.set(key, rows);
  }
  const names = await lookupNames(group, buckets, db);
  const makeRow = (label: string, rows: typeof sales): MetricRow => {
    if (!costs) {
      const amounts = rows.map(saleRevenueRial);
      const priced = amounts.filter((value): value is number => value !== null);
      return {
        label, sample: rows.length,
        value: rows.length && !priced.length ? null : Math.round(priced.reduce((sum, value) => sum + value, 0)),
        gap: priced.length < rows.length ? `${rows.length - priced.length} سند بدون نرخ تسعیر معتبر` : undefined,
      };
    }
    const profit = grossProfitOf(rows, costs);
    const gap = [
      profit.missingRateSales ? `${profit.missingRateSales} سند بدون نرخ تسعیر معتبر` : "",
      profit.uncostedLines.length ? `${profit.uncostedLines.length} ردیف بدون هزینه، پوشش هزینه ${profit.coveragePercent}٪` : "",
    ].filter(Boolean).join("، ");
    const hasCostedRevenue = profit.costedRevenueRial > 0;
    return {
      label, sample: rows.length, gap: gap || undefined,
      value: metric === "gross_margin"
        ? (hasCostedRevenue ? profit.grossProfitRial / profit.costedRevenueRial * 100 : null)
        : (hasCostedRevenue || !rows.length ? profit.grossProfitRial : null),
    };
  };
  return {
    total: makeRow("کل", sales),
    rows: [...buckets].map(([key, rows]) => makeRow(names.get(key) ?? (key || "ثبت‌نشده"), rows)),
  };
}

export async function managementMetrics(
  args: Record<string, unknown>, user: AuthUser, database?: Prisma.TransactionClient,
): Promise<MetricReport | { error: string }> {
  if (typeof args.metric !== "string" || !Object.hasOwn(MANAGEMENT_METRICS, args.metric)) {
    return { error: "شاخص مدیریتی مورد درخواست تعریف نشده است." };
  }
  const metric = args.metric as Metric;
  const group = (args.groupBy ?? "total") as MetricGroup;
  const allowedGroups: readonly string[] = MANAGEMENT_METRICS[metric].groups;
  const additional = args.additionalGroups === undefined ? [] : args.additionalGroups;
  if (!Array.isArray(additional) || additional.length > 3) return { error: "حداکثر چهار تفکیک در یک گزارش قابل اجراست." };
  const groups = [...new Set([group, ...additional])] as MetricGroup[];
  const incompatible = groups.findIndex(group => !allowedGroups.includes(group));
  if (incompatible >= 0) {
    const label = typeof groups[incompatible] === "string" ? reportDimension(groups[incompatible])?.label : undefined;
    return { error: label ? `تفکیک «${label}» برای شاخص «${MANAGEMENT_METRICS[metric].label}» پشتیبانی نمی‌شود.`
      : "این تفکیک برای شاخص انتخاب‌شده پشتیبانی نمی‌شود." };
  }

  const distinctCustomers = metric === "requesting_customers";
  const project = distinctCustomers || metric.startsWith("project_") || metric === "decided_win_rate";
  if (!hasPermission(user, project ? "projects" : "proformas")) {
    return { error: "حساب شما اجازهٔ خواندن منبع این گزارش را ندارد." };
  }
  if (((distinctCustomers || groups.some(group => group === "customer" || !!reportDimension(group).customerField)) &&
    !hasPermission(user, "customers")) || (groups.includes("campaign") && !hasPermission(user, "adEffectiveness"))) {
    return { error: "حساب شما اجازهٔ خواندن این تفکیک گزارش را ندارد." };
  }
  if ((metric === "gross_profit" || metric === "gross_margin") && !canSeeCosts(user)) {
    return { error: "حساب شما اجازهٔ دیدن سود و بهای تمام‌شده را ندارد." };
  }
  const period = readWindow(args.fromDate, args.toDate);
  const wantsComparison = args.compareFromDate !== undefined || args.compareToDate !== undefined;
  const comparison = wantsComparison ? readWindow(args.compareFromDate, args.compareToDate) : null;
  if (!period || (wantsComparison && (!comparison?.from || !comparison.to || !period.from || !period.to))) {
    return { error: "بازه معتبر نیست. برای مقایسهٔ دو دوره، ابتدا و انتهای هر دو را مشخص کنید." };
  }
  if (wantsComparison && groups.some(group => group !== "total")) return { error: "مقایسهٔ دوره‌ها فقط برای مقدار کل پشتیبانی می‌شود." };
  const customerId = typeof args.customerId === "string" && args.customerId ? args.customerId : undefined;
  if (customerId && !hasPermission(user, "customers")) return { error: "دسترسی به اطلاعات مشتریان برای این حساب فعال نیست." };
  const measure = distinctCustomers ? readRequestingCustomers : project ? readProjects : readQuotes;
  const read = async (db: Prisma.TransactionClient): Promise<MetricReport | { error: string }> => {
    const customer = customerId ? await db.customer.findUnique({
      where: { id: customerId }, select: { companyName: true, firstName: true, lastName: true },
    }) : null;
    if (customerId && !customer) return { error: "شناسهٔ مشتری در ERP پیدا نشد." };
    const [current, previous, ...others] = await Promise.all([
      measure(metric, group, period, customerId, user, db),
      comparison ? measure(metric, group, comparison, customerId, user, db) : null,
      ...groups.slice(1).map(group => measure(metric, group, period, customerId, user, db)),
    ]);
    const customerName = customer ? customer.companyName || [customer.firstName, customer.lastName].filter(Boolean).join(" ") : undefined;
    const report: MetricReport = { metric, groupBy: group, period, customer: customerName, ...current };
    if (others.length) report.breakdowns = others.map((result, i) => ({ groupBy: groups[i + 1], rows: result.rows }));
    if (comparison && previous) {
      const prior = previous.total.value;
      const difference = !current.total.gap && !previous.total.gap && current.total.value !== null && prior !== null
        ? current.total.value - prior : null;
      report.comparison = {
        period: comparison, total: previous.total, difference,
        relativePercent: MANAGEMENT_METRICS[metric].unit !== "percent" && difference !== null && prior !== null && prior > 0
          ? difference / prior * 100 : null,
      };
    }
    return report;
  };
  if (database) return read(database);
  const db = getDb();
  return comparison || groups.length > 1 ? db.$transaction(read, { isolationLevel: "Serializable", timeout: 15_000 }) : read(db);
}
