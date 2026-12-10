import { hasPermission, type AuthUser } from "../../auth";
import { getDb } from "../../db";
import { dateToJalali, jalaliToDate, normalizeJalali } from "../../dates";
import { visibilityClause as projectVisibility } from "../projectService";
import { visibilityClause as proformaVisibility } from "../proformaService";
import { afterSalesIsOpen } from "../../../utils/moduleStatuses";
import type { DurationReportRow, DurationReportSummary } from "../../../utils/assistantReports";

export const DURATION_MEASURES = {
  request_to_proforma_sent: "از دریافت درخواست تا اولین ارسال پیش‌فاکتور مالی، یک نمونه برای هر پروژه",
  request_to_proforma_issued: "از دریافت درخواست تا اولین صدور پیش‌فاکتور مالی",
  request_to_technical_offer_sent: "از دریافت درخواست تا اولین ارسال پیشنهاد فنی",
  request_to_supplier_inquiry: "از دریافت درخواست تا ثبت اولین استعلام تأمین‌کننده",
  request_to_win: "از دریافت درخواست تا برنده‌شدن پروژه",
  proforma_sent_to_win: "از اولین ارسال پیش‌فاکتور مالی تا برنده‌شدن پروژه",
  request_to_first_delivery: "از دریافت درخواست تا اولین تحویل قطعی به مشتری",
  win_to_first_delivery: "از برنده‌شدن پروژه تا اولین تحویل قطعی به مشتری",
  proforma_issue_to_sent: "از صدور تا ارسال هر پیش‌فاکتور مالی",
  technical_offer_sent_to_approval: "از ارسال تا تأیید هر پیشنهاد فنی",
  purchase_to_shipment: "از ثبت سفارش خرید تا حمل همان سفارش",
  purchase_to_goods_ready: "زمان آماده‌سازی کالا در سفارش خارجی از تاریخ ثبت سفارش تا تاریخ آماده‌شدن کالا",
  payment_to_goods_ready: "زمان آماده‌سازی کالا در سفارش خارجی از تاریخ پرداخت تا تاریخ آماده‌شدن کالا، فقط اگر پرداخت به‌عنوان مبدأ خواسته شود",
  purchase_to_warehouse: "از ثبت سفارش خرید تا رسید انبار همان سفارش",
  shipment_to_clearance: "از حمل تا ترخیص همان سفارش",
  service_request_to_completion: "از دریافت درخواست خدمات پس از فروش تا پایان کار پروندهٔ بسته‌شده",
} as const;

export type DurationMeasure = keyof typeof DURATION_MEASURES;

export interface DurationQuery {
  measure: DurationMeasure;
  fromDate?: string;
  toDate?: string;
  projectCode?: string;
  customerId?: string;
  excludeOutliers?: boolean;
  maxDays?: number;
}

interface DatePair {
  reference: string;
  name?: string;
  start: Date | null;
  end: Date | null;
  usedRegistrationDate?: boolean;
}

interface DurationRange {
  from: Date | null;
  to: Date;
  today: Date;
}

const DAY_MS = 86_400_000;
const SCAN_LIMIT = 10_000;

const projectMeasures = [
  "request_to_proforma_sent", "request_to_proforma_issued", "request_to_technical_offer_sent",
  "request_to_supplier_inquiry", "request_to_win", "proforma_sent_to_win",
  "request_to_first_delivery", "win_to_first_delivery",
] as const satisfies readonly DurationMeasure[];

type ProjectMeasure = typeof projectMeasures[number];

function isProjectMeasure(measure: DurationMeasure): measure is ProjectMeasure {
  return projectMeasures.some((item) => item === measure);
}

function projectFilter(query: Pick<DurationQuery, "projectCode" | "customerId">, user: AuthUser) {
  return {
    ...projectVisibility(user),
    ...(query.projectCode ? { code: query.projectCode } : {}),
    ...(query.customerId ? { customerId: query.customerId } : {}),
  };
}

// A "request" uses the project form's opportunity date. Some older projects
// only have a registration date, so the report explicitly counts that fallback.
function requestStart(project: { opportunityDate: Date | null; creationDate: Date }) {
  return {
    start: project.opportunityDate ?? project.creationDate,
    usedRegistrationDate: !project.opportunityDate,
  };
}

async function projectPairs(
  query: DurationQuery & { measure: ProjectMeasure }, user: AuthUser, range: DurationRange, db: ReturnType<typeof getDb>,
): Promise<DatePair[]> {
  const { measure } = query;
  const quotation = measure === "request_to_proforma_sent" || measure === "request_to_proforma_issued"
    || measure === "request_to_technical_offer_sent" || measure === "proforma_sent_to_win";
  const issue = measure === "request_to_proforma_issued";
  const inquiry = measure === "request_to_supplier_inquiry";
  const delivery = measure === "request_to_first_delivery" || measure === "win_to_first_delivery";
  const quoteDate = issue ? "issueDate" : "sentDate";
  const dateWindow = { gte: range.from ?? undefined, lte: range.to };
  const quoteScope = {
    ...proformaVisibility(user),
    proformaType: measure === "request_to_technical_offer_sent" ? "TECHNICAL" : "FINANCIAL",
    ...(issue ? {} : { sentDate: { not: null } }),
  };
  const cohort = measure === "proforma_sent_to_win"
    ? { OR: [
      { proformas: { none: quoteScope } },
      { proformas: {
        some: { ...quoteScope, sentDate: dateWindow },
        ...(range.from ? { none: { ...quoteScope, sentDate: { lt: range.from } } } : {}),
      } },
    ] }
    : measure === "win_to_first_delivery"
      ? { OR: [{ winningDate: dateWindow }, { winningDate: null }] }
      : { OR: [{ opportunityDate: dateWindow }, { opportunityDate: null, creationDate: dateWindow }] };

  const rows = await db.project.findMany({
    where: { AND: [projectFilter(query, user), cohort] },
    orderBy: [{ creationDate: "desc" }, { id: "asc" }],
    take: SCAN_LIMIT + 1,
    select: {
      code: true, name: true, opportunityDate: true, creationDate: true, winningDate: true,
      // A revision cancelled after it was sent still records the original
      // response. A draft with no sent date cannot become a send via issueDate.
      proformas: quotation ? {
        where: quoteScope,
        orderBy: { [quoteDate]: "asc" },
        take: 1,
        select: { sentDate: true, issueDate: true },
      } : false,
      inquiries: inquiry ? {
        orderBy: { creationDate: "asc" }, take: 1, select: { creationDate: true },
      } : false,
      deliveries: delivery ? {
        where: { actualDeliveryDate: { not: null } },
        orderBy: { actualDeliveryDate: "asc" }, take: 1, select: { actualDeliveryDate: true },
      } : false,
    },
  });
  return rows.map((row) => {
    const identity = { reference: row.code, name: row.name };
    const firstQuote = row.proformas?.[0]?.[quoteDate] ?? null;
    const firstDelivery = row.deliveries?.[0]?.actualDeliveryDate ?? null;
    if (measure === "proforma_sent_to_win") {
      return { ...identity, start: firstQuote, end: row.winningDate };
    }
    if (measure === "win_to_first_delivery") {
      return { ...identity, start: row.winningDate, end: firstDelivery };
    }
    const end = measure === "request_to_win" ? row.winningDate
      : quotation ? firstQuote
      : inquiry ? row.inquiries?.[0]?.creationDate ?? null
      : firstDelivery;
    return { ...identity, ...requestStart(row), end };
  });
}

async function otherPairs(
  query: DurationQuery, user: AuthUser, range: DurationRange, db: ReturnType<typeof getDb>,
): Promise<DatePair[]> {
  const { measure } = query;
  const dateWindow = { gte: range.from ?? undefined, lte: range.to };
  if (measure === "proforma_issue_to_sent" || measure === "technical_offer_sent_to_approval") {
    const technical = measure === "technical_offer_sent_to_approval";
    const rows = await db.proforma.findMany({
      where: {
        ...proformaVisibility(user),
        ...(query.projectCode ? { project: projectFilter({ projectCode: query.projectCode }, user) } : {}),
        ...(query.customerId ? { customerId: query.customerId } : {}),
        proformaType: technical ? "TECHNICAL" : "FINANCIAL",
        ...(technical ? { OR: [{ sentDate: dateWindow }, { sentDate: null }] } : { issueDate: dateWindow }),
      },
      orderBy: [{ issueDate: "desc" }, { id: "asc" }], take: SCAN_LIMIT + 1,
      select: { proformaNumber: true, issueDate: true, sentDate: true, technicalApprovedDate: true },
    });
    return rows.map((row) => ({
      reference: row.proformaNumber,
      start: technical ? row.sentDate : row.issueDate,
      end: technical ? row.technicalApprovedDate : row.sentDate,
    }));
  }
  const project = query.projectCode || query.customerId ? projectFilter(query, user) : undefined;
  if (measure === "service_request_to_completion") {
    const rows = await db.afterSalesService.findMany({
      where: { project, OR: [{ requestDate: dateWindow }, { requestDate: null }] },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: SCAN_LIMIT + 1,
      select: { project: { select: { code: true } }, requestDate: true, endDate: true, status: true },
    });
    return rows.map((row) => ({
      reference: row.project.code, start: row.requestDate, end: afterSalesIsOpen(row.status) ? null : row.endDate,
    }));
  }
  const rows = await db.purchaseOrder.findMany({
    where: {
      project, ...(measure === "shipment_to_clearance"
        ? { OR: [{ shipmentDate: dateWindow }, { shipmentDate: null }] }
        : measure === "payment_to_goods_ready"
          ? { OR: [{ paymentDate: dateWindow }, { paymentDate: null }] }
          : { orderDate: dateWindow }),
      ...((measure === "purchase_to_goods_ready" || measure === "payment_to_goods_ready")
        ? { status: { not: "پیش‌نویس" } } : {}),
    },
    orderBy: [{ orderDate: "desc" }, { id: "asc" }], take: SCAN_LIMIT + 1,
    select: { poNumber: true, orderDate: true, shipmentDate: true, clearanceDate: true, receivedDate: true, paymentDate: true, goodsReadyDate: true },
  });
  return rows.map((row) => ({
    reference: row.poNumber,
    start: measure === "shipment_to_clearance" ? row.shipmentDate : measure === "payment_to_goods_ready" ? row.paymentDate : row.orderDate,
    end: measure === "purchase_to_shipment" ? row.shipmentDate
      : measure === "shipment_to_clearance" ? row.clearanceDate
      : measure === "purchase_to_goods_ready" || measure === "payment_to_goods_ready" ? row.goodsReadyDate : row.receivedDate,
  }));
}

function mean(days: number[]): number | null {
  return days.length ? Math.round((days.reduce((sum, day) => sum + day, 0) / days.length) * 10) / 10 : null;
}

function percentile(sorted: number[], fraction: number): number {
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}

/** Use the upper Tukey fence for explicitly requested statistical exclusions. */
function appliedAdjustment(days: number[], query: Pick<DurationQuery, 'maxDays' | 'excludeOutliers'>) {
  if (query.maxDays !== undefined) return { method: 'explicit' as const, maxDays: query.maxDays };
  if (!query.excludeOutliers) return null;
  if (days.length < 8) return { method: 'iqr' as const, maxDays: null };
  const q1 = percentile(days, .25);
  const q3 = percentile(days, .75);
  // Durations are integer days, so flooring yields the exact inclusive cutoff.
  return { method: 'iqr' as const, maxDays: Math.floor(q3 + 1.5 * (q3 - q1)) };
}

export function adjustDurationRows(rows: DurationReportRow[], query: Pick<DurationQuery, 'maxDays' | 'excludeOutliers'>) {
  const days = rows.flatMap((row) => row.days === null ? [] : [row.days]).reverse();
  const rule = appliedAdjustment(days, query);
  const maxDays = rule?.maxDays;
  const kept = maxDays == null ? days : days.filter((day) => day <= maxDays);
  return {
    days,
    rows: rows.map((row): DurationReportRow => row.days === null ? row : {
      ...row, state: maxDays != null && row.days > maxDays ? 'excluded' : 'included',
    }),
    adjustment: rule ? { ...rule, excludedCount: days.length - kept.length, sampleCount: kept.length,
      averageDays: maxDays == null ? null : mean(kept) } : null,
  };
}

/** Compute both the summary and the rows it was derived from. */
export function summarizeDatePairs(
  pairs: readonly DatePair[], range: DurationRange, query: Pick<DurationQuery, 'maxDays' | 'excludeOutliers'> = {},
) {
  let missingStartCount = 0;
  let missingEndCount = 0;
  let invalidDatesCount = 0;
  let registrationFallbackCount = 0;
  const rows: DurationReportRow[] = [];
  for (const pair of pairs) {
    if (pair.start && (pair.start > range.to || (range.from && pair.start < range.from))) continue;
    const row: DurationReportRow = {
      reference: pair.reference, name: pair.name, from: dateToJalali(pair.start), to: dateToJalali(pair.end),
      days: null, state: 'included', usedRegistrationDate: !!pair.usedRegistrationDate,
    };
    if (!pair.start) {
      missingStartCount++;
      row.state = 'missing_start';
    } else if (!pair.end) {
      missingEndCount++;
      row.state = 'missing_end';
    } else if (pair.end < pair.start || pair.end > range.today) {
      invalidDatesCount++;
      row.state = 'invalid_dates';
    } else {
      if (pair.usedRegistrationDate) registrationFallbackCount++;
      row.days = (pair.end.getTime() - pair.start.getTime()) / DAY_MS;
    }
    rows.push(row);
  }
  rows.sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  const adjusted = adjustDurationRows(rows, query);
  const { days } = adjusted;
  return {
    sampleCount: days.length, missingStartCount, missingEndCount, invalidDatesCount, registrationFallbackCount,
    averageDays: mean(days), medianDays: days.length ? percentile(days, .5) : null,
    minDays: days[0] ?? null, maxDays: days.at(-1) ?? null,
    adjustment: adjusted.adjustment, rows: adjusted.rows,
  };
}

export async function processDurations(
  query: DurationQuery, user: AuthUser, todayJalali: string, database?: ReturnType<typeof getDb>,
): Promise<{ error: string } | { summary: DurationReportSummary; rows: DurationReportRow[]; projects: boolean }> {
  const { measure } = query;
  if (query.maxDays !== undefined && (!Number.isSafeInteger(query.maxDays) || query.maxDays < 0)) {
    return { error: "سقف مدت باید یک عدد صحیح نامنفی برحسب روز باشد." };
  }
  const today = jalaliToDate(todayJalali)!;
  const from = query.fromDate ? jalaliToDate(query.fromDate) : null;
  const to = query.toDate ? jalaliToDate(query.toDate) : today;
  if ((query.fromDate && (!from || dateToJalali(from) !== normalizeJalali(query.fromDate))) ||
      !to || (query.toDate && dateToJalali(to) !== normalizeJalali(query.toDate)) || (from && from > to) || to > today) {
    return { error: "بازهٔ تاریخ شروع رویداد را با تاریخ شمسی معتبر و تا امروز مشخص کنید." };
  }
  if ((measure === "request_to_first_delivery" || measure === "win_to_first_delivery" ||
      measure === "service_request_to_completion") && !hasPermission(user, "packagingDelivery")) {
    return { error: "این محاسبه به دسترسی ماژول تحویل و خدمات پس از فروش نیاز دارد." };
  }
  if (measure === "request_to_supplier_inquiry" && !hasPermission(user, "suppliers")) {
    return { error: "این محاسبه به دسترسی ماژول تأمین‌کنندگان نیاز دارد." };
  }
  if ((measure === "purchase_to_shipment" || measure === "purchase_to_warehouse" ||
      measure === "shipment_to_clearance" || measure === "purchase_to_goods_ready" ||
      measure === "payment_to_goods_ready") && !hasPermission(user, "purchaseOrders")) {
    return { error: "این محاسبه به دسترسی ماژول سفارش خرید نیاز دارد." };
  }

  const db = database ?? getDb();
  const range = { from, to, today };
  const rows = isProjectMeasure(measure)
    ? await projectPairs({ ...query, measure }, user, range, db) : await otherPairs(query, user, range, db);
  const truncated = rows.length > SCAN_LIMIT;
  const { rows: reportRows, ...stats } = summarizeDatePairs(rows.slice(0, SCAN_LIMIT), range, query);
  return {
    rows: reportRows, projects: isProjectMeasure(measure),
    summary: {
      measured: DURATION_MEASURES[measure], unit: "روز تقویمی",
      range: { from: dateToJalali(from), to: dateToJalali(to), basis: "تاریخ رویداد آغاز" },
      projectCode: query.projectCode ?? null,
      scannedRecords: Math.min(rows.length, SCAN_LIMIT), truncated, ...stats,
      notes: [
        ...(measure.startsWith("request_to_") ? ["مبدأ تاریخ ایجاد فرصت در CRM است. برای پروژه‌های فاقد آن، تاریخ ثبت پروژه استفاده شده است."] : []),
        ...(truncated ? ["تعداد رکوردها از سقف بررسی بیشتر است و آمار بخشی از بازه را پوشش می‌دهد."] : []),
      ],
    },
  };
}
