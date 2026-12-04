import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { assistantApi } from '../api/assistant';
import { projectCodeHref } from '../utils/appLinks';
import type { AssistantDurationReport, DurationReportPage, DurationReportRow, DurationReportView } from '../utils/assistantReports';

const number = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
const days = (value: number | null) => value === null ? '—' : `${number.format(value)} روز`;

const STATE_TEXT: Record<DurationReportRow['state'], string> = {
  included: 'در محاسبه', excluded: 'کنار گذاشته‌شده', missing_start: 'تاریخ شروع ندارد',
  missing_end: 'تاریخ پایان ندارد', invalid_dates: 'تاریخ نامعتبر',
};

export default function AssistantDurationReportCard({ report, canOpenProjects }: {
  report: AssistantDurationReport;
  canOpenProjects: boolean;
}) {
  const [open, setOpen] = useState(!!report.showRows);
  const [view, setView] = useState<DurationReportView>(report.adjustment?.maxDays != null ? 'included' : 'all');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<DurationReportPage | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setResult(null);
    setError('');
    assistantApi.durationReportPage(report.id, view, page, request.signal).then((value) => {
      if (!request.signal.aborted) setResult(value);
    }).catch((err) => {
      if (!request.signal.aborted) setError(err instanceof ApiError ? err.message : 'جدول گزارش بارگیری نشد.');
    });
    return () => request.abort();
  }, [open, report.id, view, page]);

  const { adjustment, range } = report;
  const incomplete = report.missingStartCount + report.missingEndCount + report.invalidDatesCount;
  const metrics = [
    { label: 'میانگین کل', value: days(report.averageDays) },
    ...(adjustment?.maxDays != null ? [{ label: 'میانگین تعدیل‌شده', value: days(adjustment.averageDays) }] : []),
    { label: 'میانه', value: days(report.medianDays) },
  ];
  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;

  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-indigo-200 bg-white p-3 text-xs leading-6">
      <header>
        <h3 className="text-sm font-bold leading-6 text-slate-950">{report.measured}</h3>
        <p className="text-slate-600">
          {range.from ? <>از <bdi>{range.from}</bdi></> : 'از قدیمی‌ترین تاریخ موجود'} تا <bdi>{range.to}</bdi> بر اساس تاریخ شروع
          {report.projectCode && <> · <bdi>{report.projectCode}</bdi></>}
        </p>
      </header>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {metrics.map((metric) => (
          <div key={metric.label} className="rounded-lg bg-indigo-50 px-2.5 py-1.5">
            <dt className="text-slate-700">{metric.label}</dt>
            <dd className="text-sm font-bold text-indigo-950">{metric.value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1 text-slate-700">
        <p>{number.format(report.sampleCount)} رکورد قابل‌محاسبه از {number.format(report.scannedRecords)} رکورد بررسی‌شده</p>
        {!report.sampleCount && <p>در این بازه هیچ رکوردی با هر دو تاریخ معتبر پیدا نشد.</p>}
        {adjustment && (adjustment.maxDays == null ? (
          <p>برای تشخیص آماری موارد پرت حداقل ۸ نمونه لازم است. می‌توانید سقف روز را مشخص کنید.</p>
        ) : (
          <p>
            {adjustment.method === 'iqr' ? 'سقف آماری (دامنهٔ بین چارکی)' : 'سقف درخواستی'} {days(adjustment.maxDays)}
            {' · '}{number.format(adjustment.excludedCount)} مورد خارج از سقف · {number.format(adjustment.sampleCount)} نمونه در میانگین تعدیل‌شده
          </p>
        ))}
        {incomplete > 0 && (
          <p>{number.format(incomplete)} رکورد ناقص یا نامعتبر · {number.format(report.missingStartCount)} بدون شروع · {number.format(report.missingEndCount)} بدون پایان · {number.format(report.invalidDatesCount)} تاریخ نامعتبر</p>
        )}
        {report.registrationFallbackCount > 0 && <p>مبدأ {number.format(report.registrationFallbackCount)} نمونه تاریخ ثبت پروژه است.</p>}
        {report.notes.map((note) => <p key={note} className={report.truncated ? 'text-amber-800' : 'text-slate-600'}>{note}</p>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-lg border border-indigo-200 px-2.5 py-1 font-bold text-indigo-800 hover:bg-indigo-50">
          {open ? 'بستن فهرست' : report.projects ? 'فهرست پروژه‌های گزارش' : 'فهرست رکوردهای گزارش'}
        </button>
        {open && (
          <select aria-label="ردیف‌های گزارش" value={view} className="rounded-lg border border-slate-200 bg-white px-2 py-1" onChange={(event) => {
            setView(event.target.value as DurationReportView);
            setPage(1);
          }}>
            <option value="all">همهٔ ردیف‌ها</option>
            <option value="included">ردیف‌های میانگین {adjustment?.maxDays != null ? 'تعدیل‌شده' : 'کل'}</option>
            {adjustment?.maxDays != null && <option value="excluded">خارج از سقف</option>}
            <option value="incomplete">ناقص یا نامعتبر</option>
          </select>
        )}
      </div>
      {open && !result && <p role={error ? 'alert' : 'status'} className={error ? 'text-rose-700' : 'text-slate-500'}>{error || 'در حال بارگیری فهرست…'}</p>}
      {open && result && (result.rows.length ? (
        <>
          <div tabIndex={0} role="region" aria-label="فهرست رکوردهای گزارش زمانی" className="max-w-full overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full text-right">
              <thead className="bg-slate-100 text-slate-700">
                <tr>{[report.projects ? 'پروژه' : 'مرجع', 'شروع', 'پایان', 'مدت', 'وضعیت'].map((column) => <th key={column} scope="col" className="whitespace-nowrap px-2.5 py-1.5">{column}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.rows.map((row, index) => (
                  <tr key={`${row.reference}-${index}`}>
                    <th scope="row" className="min-w-28 px-2.5 py-1.5 text-right font-medium">
                      {report.projects && canOpenProjects ? (
                        <a dir="ltr" href={projectCodeHref(row.reference)} target="_blank" rel="noopener" className="font-bold text-indigo-700 hover:underline">{row.reference}</a>
                      ) : <bdi>{row.reference}</bdi>}
                      {row.name && <span className="block text-slate-600">{row.name}</span>}
                    </th>
                    <td className="whitespace-nowrap px-2.5 py-1.5"><bdi>{row.from ?? '—'}</bdi>{row.usedRegistrationDate && <span className="block text-[10px] text-slate-500">ثبت پروژه</span>}</td>
                    <td className="whitespace-nowrap px-2.5 py-1.5"><bdi>{row.to ?? '—'}</bdi></td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 font-bold">{days(row.days)}</td>
                    <td className={`whitespace-nowrap px-2.5 py-1.5 ${row.state === 'included' ? 'text-slate-600' : 'text-amber-800'}`}>{STATE_TEXT[row.state]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)} className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40">قبلی</button>
            <span>صفحهٔ {number.format(result.page)} از {number.format(pages)}</span>
            <button type="button" disabled={result.page >= pages} onClick={() => setPage(result.page + 1)} className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40">بعدی</button>
          </div>}
        </>
      ) : <p className="text-slate-500">ردیفی با این وضعیت در گزارش وجود ندارد.</p>)}
    </section>
  );
}
