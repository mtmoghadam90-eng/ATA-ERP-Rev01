import { createHash, randomUUID } from "node:crypto";
import type { AuthUser } from "../../auth";
import type { AssistantDurationReport, DurationReportPage, DurationReportView } from "../../../utils/assistantReports";
import { adjustDurationRows, processDurations, type DurationQuery } from "./processDurations";

type DurationData = Exclude<Awaited<ReturnType<typeof processDurations>>, { error: string }>;
type ReportError = { error: string; status: 404 | 409 };

interface SavedReport {
  userId: string;
  query: DurationQuery;
  todayJalali: string;
  fingerprint: string;
  expiresAt: number;
}

const REPORT_TTL_MS = 30 * 60_000;
const MAX_SAVED_REPORTS = 256;
const PAGE_SIZE = 10;
const reports = new Map<string, SavedReport>();

function fingerprint(data: DurationData): string {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export function saveDurationReport(
  data: DurationData, query: DurationQuery, user: AuthUser, todayJalali: string, showRows = false,
): AssistantDurationReport {
  const now = Date.now();
  for (const [id, report] of reports) if (report.expiresAt <= now) reports.delete(id);
  if (reports.size >= MAX_SAVED_REPORTS) reports.delete(reports.keys().next().value!);
  const id = randomUUID();
  reports.set(id, { userId: user.id, query, todayJalali, fingerprint: fingerprint(data), expiresAt: now + REPORT_TTL_MS });
  return { ...data.summary, id, projects: data.projects, showRows };
}

function ownedReport(id: string, user: AuthUser): SavedReport | undefined {
  const report = reports.get(id);
  return report?.userId === user.id && report.expiresAt > Date.now() ? report : undefined;
}

async function readReport(id: string, user: AuthUser, evaluate = processDurations): Promise<{ stored: SavedReport; data: DurationData } | ReportError> {
  const stored = ownedReport(id, user);
  if (!stored) return { error: "گزارش در دسترس نیست یا مهلت آن گذشته است. سؤال اصلی را دوباره بپرسید.", status: 404 } as const;
  // Re-run the scoped read. A changed record or permission must never expose
  // a stale snapshot or silently swap in rows from a different calculation.
  const data = await evaluate(stored.query, user, stored.todayJalali);
  if ('error' in data || fingerprint(data) !== stored.fingerprint) {
    return { error: "داده‌ها یا دسترسی این گزارش تغییر کرده‌اند. برای محاسبهٔ تازه، سؤال اصلی را دوباره بپرسید.", status: 409 } as const;
  }
  return { stored, data };
}

export async function durationReportPage(
  id: string, user: AuthUser, view: DurationReportView, requestedPage: number, evaluate = processDurations,
): Promise<DurationReportPage | ReportError> {
  const result = await readReport(id, user, evaluate);
  if ('error' in result) return result;
  const all = result.data.rows;
  const rows = view === 'all' ? all : all.filter((row) => view === 'incomplete' ? row.days === null : row.state === view);
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
  return { total: rows.length, page, pageSize: PAGE_SIZE, rows: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) };
}

export async function reopenDurationReport(
  id: string, user: AuthUser, adjustment?: Pick<DurationQuery, 'maxDays' | 'excludeOutliers'>,
): Promise<AssistantDurationReport | ReportError> {
  const result = await readReport(id, user);
  if ('error' in result) return result;
  const { stored, data } = result;
  if (!adjustment) return { ...data.summary, id, projects: data.projects, showRows: true };
  const query = { ...stored.query, maxDays: undefined, excludeOutliers: undefined, ...adjustment };
  const updated = adjustDurationRows(data.rows, query);
  const refined = { ...data, rows: updated.rows, summary: { ...data.summary, adjustment: updated.adjustment } };
  return saveDurationReport(refined, query, user, stored.todayJalali, true);
}

export function isDurationListFollowUp(question: string): boolean {
  const plain = question.replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\u200c\s]+/g, ' ').replace(/[؟?!،.]+$/u, '').trim();
  return /^(?:(?:لیست|فهرست)ش|(?:لیست|فهرست|جدول)(?: (?:همون|همین|پروژه ها|پرونده ها|ردیف ها|نتایج))?(?: با (?:زمانشون|مدتشون|مدت هر پروژه))?|(?:کدوم|کدام) پروژه ها)(?: (?:رو|را))?(?: (?:بده|نشون بده|نشان بده|بگو))?$/u.test(plain);
}
