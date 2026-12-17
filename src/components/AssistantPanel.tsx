import { useCallback, useEffect, useRef, useState } from 'react';
import { History, Loader2, Send, Sparkles, Plus } from 'lucide-react';
import { ApiError } from '../api/client';
import { AssistantStatus, AssistantStep, ConversationSummary, assistantApi } from '../api/assistant';
import type { AssistantDurationReport } from '../utils/assistantReports';
import AssistantMarkdown from './AssistantMarkdown';
import AssistantDurationReportCard from './AssistantDurationReport';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  steps?: AssistantStep[];
  reports?: AssistantDurationReport[];
  failed?: boolean;
}

const SUGGESTIONS = [
  'روی پروژه‌های برنده امسال چقدر سود کرده‌ایم؟',
  'کدام پروژه‌ها بیشتر از ۱۰ روز است که هیچ فعالیتی رویشان ثبت نشده؟',
  'میانگین زمان انجام هر دسته‌بندی فعالیت چقدر است؟',
  'میانگین زمان دریافت درخواست تا اولین ارسال پیش‌فاکتور چقدر بوده؟',
  'کدام کالاها موجودی‌شان به حداقل رسیده؟',
];

/**
 * «مشاور کسب‌وکار» — the questions the adviser tools exist for, one press away.
 *
 * Always drawn, not only on an empty conversation: the adviser is asked at the
 * start of a day and again after the first answer. The customer question cannot
 * be sent as it stands — it needs a name — so it fills the box instead and
 * leaves the cursor where the name goes.
 */
export const ADVISOR_PROMPTS: { label: string; text: string; fillOnly?: boolean }[] = [
  {
    label: 'کارهای عقب‌افتاده و فراموش‌شده',
    text: 'به‌عنوان مشاور کسب‌وکار، چه کارهایی عقب افتاده یا به نظر می‌رسد فراموش شده؟ مهم‌ترین‌ها را با رکوردشان و کاری که امروز باید کرد بگو.',
  },
  {
    label: 'گلوگاه‌های کار',
    text: 'گلوگاه‌های کار کجاست؟ کار در کدام مراحل انباشته شده و روی دوش چه کسانی است؟',
  },
  {
    label: 'پیشنهاد بهبود فرایند',
    text: 'بر اساس داده‌های واقعی (گلوگاه‌ها، دلایل باخت، سلامت پیگیری فروش) چه بهبودهایی در فرایندها پیشنهاد می‌کنی؟',
  },
  {
    label: 'برای یک مشتری چه کنم؟',
    text: 'برای مشتری «» الان چه کارهایی می‌توانم انجام بدهم که مفید باشد و به فروش برسد؟',
    fillOnly: true,
  },
];

export default function AssistantPanel({ canOpenProjects = false }: { canOpenProjects?: boolean }) {
  const [showHistory, setShowHistory] = useState(false);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [showSteps, setShowSteps] = useState<number | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const sendGuard = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    assistantApi.status()
      .then((result) => {
        if (cancelled) return;
        setStatus(result);
      })
      .catch(() => { if (!cancelled) setStatusError(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, busy]);

  useEffect(() => {
    if (!status?.allowed) return;
    let cancelled = false;
    assistantApi.conversations(historySearch, historyPage)
      .then(result => { if (!cancelled) { setConversations(result.rows); setHistoryTotal(result.total); setHistoryError(''); } })
      .catch(err => { if (!cancelled) setHistoryError(err instanceof ApiError ? err.message : 'خواندن تاریخچه ناموفق بود.'); });
    return () => { cancelled = true; };
  }, [status, historySearch, historyPage, historyRefresh]);

  const openConversation = async (id: string) => {
    if (busy || historyLoading || sendGuard.current) return;
    setHistoryLoading(true);
    try {
      const result = await assistantApi.conversation(id);
      setConversationId(id);
      setTurns(result.turns);
      setShowHistory(false);
      setDraft('');
      setShowSteps(null);
      setHistoryError('');
    } catch (err) {
      setHistoryError(err instanceof ApiError ? err.message : 'خواندن گفتگو ناموفق بود.');
    } finally { setHistoryLoading(false); }
  };

  const newConversation = () => {
    if (busy || historyLoading || sendGuard.current) return;
    setConversationId(null);
    setTurns([]);
    setShowHistory(false);
    setDraft('');
    setShowSteps(null);
  };

  const deleteConversation = async () => {
    if (!conversationId || busy || historyLoading || sendGuard.current) return;
    if (!window.confirm('این گفتگو حذف شود؟')) return;
    setHistoryLoading(true);
    try {
      await assistantApi.deleteConversation(conversationId);
      setConversationId(null); setTurns([]); setDraft(''); setShowSteps(null);
      setHistoryRefresh(n => n + 1);
    } catch (err) {
      setHistoryError(err instanceof ApiError ? err.message : 'حذف گفتگو ناموفق بود.');
    } finally { setHistoryLoading(false); }
  };

  const send = useCallback(async (text: string) => {
    const question = text.trim();
    if (!question || busy || historyLoading || sendGuard.current) return;
    sendGuard.current = true;

    setTurns(prev => [...prev, { role: 'user', content: question }]);
    setDraft('');
    setBusy(true);

    try {
      const id = conversationId ?? (await assistantApi.createConversation()).conversation.id;
      setConversationId(id);
      const answer = await assistantApi.sendReport(id, question);
      setHistoryRefresh(n => n + 1);
      setTurns((prev) => [...prev, answer.ok
        ? { role: 'assistant', content: answer.reply ?? '', steps: answer.steps, reports: answer.reports }
        : { role: 'assistant', content: answer.error ?? 'پاسخی دریافت نشد.', steps: answer.steps, failed: true }]);
    } catch (err) {
      setTurns((prev) => [...prev, {
        role: 'assistant',
        content: err instanceof ApiError ? err.message : 'ارتباط با دستیار برقرار نشد.',
        failed: true,
      }]);
    } finally {
      setBusy(false);
      sendGuard.current = false;
    }
  }, [busy, conversationId, historyLoading]);

  if (statusError) return <p role="alert" className="p-4 text-xs">ارتباط با دستیار برقرار نشد.</p>;
  if (!status?.allowed) return <p className="p-4 text-xs">{status ? 'دسترسی به دستیار هوشمند فعال نیست.' : 'در حال بررسی دسترسی…'}</p>;

  const notReady = !status.enabled || !status.configured;
  return (
    <div className="bg-white rounded-2xl overflow-hidden" dir="rtl">
      <div className="flex items-center justify-between gap-2 bg-indigo-50/60 px-4 py-3">
        <span className="text-xs font-semibold text-indigo-800">گزارش و تحلیل اطلاعات ERP · فقط خواندنی</span>
        <button type="button" className="flex gap-1 items-center text-xs text-indigo-700 md:hidden"
          aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}><History size={15}/> گفتگوها</button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-[14rem_minmax(0,1fr)]">
            <aside className={`${showHistory ? 'block' : 'hidden'} md:block p-3 border-b md:border-b-0 md:border-l border-slate-200 bg-slate-50 space-y-3`}>
              <button type="button" disabled={busy || historyLoading} onClick={newConversation} className="w-full rounded-xl bg-indigo-600 text-white px-3 py-2 text-sm disabled:opacity-40">+ گفتگوی جدید</button>
              <input aria-label="جستجوی تاریخچه" placeholder="جستجوی گفتگوها…" value={historySearch} onChange={e => { setHistorySearch(e.target.value); setHistoryPage(1); }} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs bg-white" />
              {historyError && <p role="alert" className="text-xs text-rose-700">{historyError}</p>}
              <div className="max-h-[42vh] overflow-y-auto space-y-1">
                {conversations.map(item => (
                  <button type="button" key={item.id} disabled={busy || historyLoading} onClick={() => void openConversation(item.id)} className={`w-full text-right truncate px-3 py-2 rounded-lg text-xs disabled:opacity-40 ${item.id === conversationId ? 'bg-indigo-100 text-indigo-800 font-bold' : 'hover:bg-slate-200 text-slate-700'}`}>{item.title}</button>
                ))}
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500">
                <button type="button" disabled={historyPage <= 1} onClick={() => setHistoryPage(n => n - 1)}>قبلی</button>
                <span>{historyPage} / {Math.max(1, Math.ceil(historyTotal / 30))}</span>
                <button type="button" disabled={historyPage * 30 >= historyTotal} onClick={() => setHistoryPage(n => n + 1)}>بعدی</button>
              </div>
              {conversationId && <button type="button" disabled={busy || historyLoading} onClick={() => void deleteConversation()} className="text-xs text-rose-700 disabled:opacity-40">حذف گفتگوی فعلی</button>}
            </aside>
          <div className="p-4 space-y-3 min-w-0">
          {notReady ? (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2 leading-6">
              {!status?.enabled
                ? 'دستیار هنوز فعال نشده است. در «تنظیمات ← دستیار هوشمند» آن را روشن کنید.'
                : 'کلید API سرویس هوش مصنوعی ثبت نشده است. در «تنظیمات ← دستیار هوشمند» آن را وارد کنید.'}
            </p>
          ) : (
            <>
              {turns.length === 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                    <Sparkles size={12} className="text-indigo-400" />
                    مثلاً بپرسید:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => void send(s)}
                        className="text-[11px] border border-slate-200 rounded-full px-3 py-1.5 text-slate-600 hover:border-indigo-300 hover:text-indigo-700 transition"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {turns.length > 0 && (
                <div className={"max-h-[52dvh] overflow-y-auto space-y-2.5 pl-1"}>
                  {turns.map((turn, index) => (
                    <div
                      key={index}
                      className={turn.role === 'user' ? 'flex justify-start' : 'flex justify-end'}
                    >
                      <div
                        className={`min-w-0 rounded-2xl px-3 py-2 text-xs leading-6 ${
                          turn.role === 'assistant' && turn.reports?.length ? 'w-full' : 'max-w-full sm:max-w-[85%]'
                        } ${
                          turn.role === 'user'
                            ? 'bg-slate-100 text-slate-800'
                            : turn.failed
                              ? 'bg-rose-50 text-rose-700 border border-rose-100'
                              : 'bg-indigo-50/70 text-slate-800 border border-indigo-100'
                        }`}
                      >
                        {!!turn.reports?.length && <div className="space-y-2">
                          {turn.reports.map((report) => <AssistantDurationReportCard key={report.id} report={report} canOpenProjects={canOpenProjects} />)}
                        </div>}
                        {turn.content && (turn.role === 'assistant' && !turn.failed
                          ? <div className={turn.reports?.length ? 'mt-2' : undefined}><AssistantMarkdown text={turn.content} /></div>
                          : <p className="whitespace-pre-wrap break-words" dir="auto">{turn.content}</p>)}

                        {/* Which records the answer came from. */}
                        {!!turn.steps?.length && (
                          <div className="mt-1.5 pt-1.5 border-t border-indigo-100/70">
                            <button
                              type="button"
                              onClick={() => setShowSteps(showSteps === index ? null : index)}
                              className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800"
                            >
                              {showSteps === index ? 'بستن جزئیات' : `جزئیات پردازش (${turn.steps.length} مرحله)`}
                            </button>
                            {showSteps === index && (
                              <ul className="mt-1 space-y-0.5">
                                {turn.steps.map((step, i) => (
                                  <li key={i} className="text-[10px] font-mono text-slate-500" dir="ltr">
                                    {step.ok ? '✓' : '✕'} {step.tool}({step.arguments.slice(0, 90)})
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                      </div>
                    </div>
                  ))}
                  {busy && (
                    <div className="flex justify-end">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-150 rounded-2xl px-3 py-2">
                        <Loader2 size={12} className="animate-spin" />
                        در حال بررسی اطلاعات…
                      </span>
                    </div>
                  )}
                  <div ref={endRef} />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 mb-2" data-advisor-prompts>
                <span className="text-[10px] font-bold text-slate-500 flex items-center gap-1">
                  <Sparkles size={11} className="text-indigo-500" />
                  مشاور کسب‌وکار:
                </span>
                {ADVISOR_PROMPTS.map((prompt) => (
                  <button
                    key={prompt.label}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!prompt.fillOnly) { void send(prompt.text); return; }
                      setDraft(prompt.text);
                      // Put the cursor between the quotes, where the name goes.
                      const at = prompt.text.indexOf('»');
                      requestAnimationFrame(() => {
                        inputRef.current?.focus();
                        inputRef.current?.setSelectionRange(at, at);
                      });
                    }}
                    className="text-[11px] border border-indigo-200 bg-indigo-50/60 rounded-full px-2.5 py-1 text-indigo-700 hover:border-indigo-400 transition disabled:opacity-40"
                  >
                    {prompt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter sends, Shift+Enter breaks the line — the shape
                    // everybody already has in their fingers.
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void send(draft);
                    }
                  }}
                  placeholder="سوالتان را بنویسید…"
                  className="min-w-0 flex-1 border border-slate-200 rounded-xl px-3 py-2 text-xs resize-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none"
                />
                <button
                  type="button"
                  disabled={busy || historyLoading || !draft.trim()}
                  onClick={() => void send(draft)}
                  className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Send size={13} />
                  بپرس
                </button>
                {turns.length > 0 && (
                  <button
                    type="button"
                    disabled={busy || historyLoading}
                    onClick={newConversation}
                    title="گفتگوی جدید"
                    className="px-2 py-2 border border-slate-200 rounded-xl text-slate-400 hover:text-rose-600 hover:border-rose-200"
                  >
                    <Plus size={13} />
                  </button>
                )}
              </div>
            </>
          )}
          </div>
        </div>
    </div>
  );
}
