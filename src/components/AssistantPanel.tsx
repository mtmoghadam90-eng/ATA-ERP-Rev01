import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bot, Check, ChevronDown, Loader2, Paperclip, Send, Sparkles, Trash2, X } from 'lucide-react';
import { ApiError } from '../api/client';
import { MAX_ASSISTANT_ATTACHMENTS, assistantAttachmentProblem } from '../utils/assistantAttachments';
import { dataChanged } from '../api/liveData';
import { AssistantAnswer, AssistantProposal, AssistantStatus, AssistantStep, ConversationSummary, assistantApi } from '../api/assistant';
import { actionResource } from '../utils/assistantActions';
import type { AssistantDurationReport } from '../utils/assistantReports';
import AssistantMarkdown from './AssistantMarkdown';
import AssistantDurationReportCard from './AssistantDurationReport';

/**
 * The assistant on the dashboard.
 *
 * A thin screen over a server-side loop: the browser sends the conversation and
 * gets back an answer. It deliberately holds no data of its own and calls no
 * other endpoint — everything the assistant knows it read on the server,
 * through the same services the rest of the API uses, so what it can see is
 * exactly what this user can see.
 *
 * The steps under each answer are not decoration. An assistant that quotes a
 * profit figure is worth nothing unless the person reading it can tell which
 * records the figure came from.
 *
 * **Nothing here writes anything on its own.** When the assistant wants to
 * record something it prepares a proposal on the server and this draws a card
 * describing it; the record is created when — and only when — «تایید و ثبت» is
 * pressed. The card is a summary, not a form: what gets written is the payload
 * the server prepared, so there is nothing on screen that could change it.
 */

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  steps?: AssistantStep[];
  proposals?: AssistantProposal[];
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

export default function AssistantPanel({ canOpenProjects = false, workspace = false }: { canOpenProjects?: boolean; workspace?: boolean }) {
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [visible, setVisible] = useState(false);
  const [open, setOpen] = useState(true);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [showSteps, setShowSteps] = useState<number | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [documents,setDocuments] = useState<{name:string;read:boolean;problem?:string}[]>([]);
  const [general, setGeneral] = useState(false);
  const [fileError, setFileError] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const sendGuard = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const canChooseQuestionMode = workspace && status?.generalQuestions === true && !files.length && !documents.length;
  const generalQuestion = canChooseQuestionMode && general;

  /*
   * Asked once, on mount, with no dependencies.
   *
   * The dashboard re-renders whenever anything on it refreshes; an effect that
   * depended on a value rebuilt per render would ask the server on every one of
   * them. Same shape of bug as the messaging screen's refetch loop.
   */
  useEffect(() => {
    let cancelled = false;
    assistantApi.status()
      .then((result) => {
        if (cancelled) return;
        setVisible(result.allowed);
        setStatus(result);
      })
      .catch(() => { if (!cancelled) setVisible(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, busy]);

  useEffect(() => {
    if (!workspace || !visible) return;
    let cancelled = false;
    assistantApi.conversations(historySearch, historyPage)
      .then(result => { if (!cancelled) { setConversations(result.rows); setHistoryTotal(result.total); setHistoryError(''); } })
      .catch(err => { if (!cancelled) setHistoryError(err instanceof ApiError ? err.message : 'خواندن تاریخچه ناموفق بود.'); });
    return () => { cancelled = true; };
  }, [workspace, visible, historySearch, historyPage, historyRefresh]);

  const openConversation = async (id: string) => {
    if (busy || working || historyLoading || sendGuard.current) return;
    setHistoryLoading(true);
    try {
      const result = await assistantApi.conversation(id);
      setConversationId(id);
      setTurns(result.turns);
      setDocuments(result.documents ?? []);
      setGeneral(false);
      setFiles([]); setFileError('');
      setDraft('');
      setShowSteps(null);
      setHistoryError('');
    } catch (err) {
      setHistoryError(err instanceof ApiError ? err.message : 'خواندن گفتگو ناموفق بود.');
    } finally { setHistoryLoading(false); }
  };

  const newConversation = () => {
    if (busy || working || historyLoading || sendGuard.current) return;
    setConversationId(null);
    setTurns([]);
    setDocuments([]);
    setGeneral(false);
    setFiles([]); setFileError('');
    setDraft('');
    setShowSteps(null);
  };

  const deleteConversation = async () => {
    if (!conversationId || busy || working || historyLoading || sendGuard.current) return;
    if (!window.confirm('این گفتگو حذف شود؟ عملیات ثبت‌شده در ERP حذف نمی‌شوند.')) return;
    setHistoryLoading(true);
    try {
      await assistantApi.deleteConversation(conversationId);
      setConversationId(null); setTurns([]); setDocuments([]); setGeneral(false); setDraft(''); setShowSteps(null); setFiles([]); setFileError('');
      setHistoryRefresh(n => n + 1);
    } catch (err) {
      setHistoryError(err instanceof ApiError ? err.message : 'حذف گفتگو ناموفق بود.');
    } finally { setHistoryLoading(false); }
  };

  const send = useCallback(async (text: string) => {
    const question = text.trim() || (workspace && files.length ? 'فایل‌های پیوست را بررسی کن.' : '');
    if (!question || busy || historyLoading || sendGuard.current) return;
    sendGuard.current = true;

    const history: Turn[] = [...turns, { role: 'user', content: question + (workspace && files.length ? '\nپیوست‌ها: '+files.map(f=>f.name).join('، ') : '') }];
    setTurns(history);
    setDraft('');
    setBusy(true);

    try {
      const previousReport = turns.at(-1)?.reports?.at(-1);
      let answer: AssistantAnswer;
      if (workspace) {
        const id = conversationId ?? (await assistantApi.createConversation()).conversation.id;
        setConversationId(id);
        const result = await assistantApi.sendConversation(id, question, files, generalQuestion);
        answer = result;
        setDocuments(result.documents ?? []);
        setFiles([]); setFileError('');
        setHistoryRefresh(n => n + 1);
      } else {
        answer = await assistantApi.ask(
          history.map((t) => ({ role: t.role, content: t.content || (t.reports?.length ? 'گزارش زمانی در رابط نمایش داده شد.' : '') })),
          previousReport?.id,
        );
      }
      setTurns((prev) => [...prev, answer.ok
        ? { role: 'assistant', content: answer.reply ?? '', steps: answer.steps, proposals: answer.proposals, reports: answer.reports }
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
  }, [busy, turns, workspace, conversationId, historyLoading, files, generalQuestion]);

  /**
   * Replaces one proposal wherever it sits, leaving the conversation alone.
   *
   * The turns are the record of what was said; a resolved proposal changes the
   * card inside a turn, not the turn.
   */
  const replaceProposal = useCallback((next: AssistantProposal) => {
    setTurns((prev) => prev.map((turn) => (
      turn.proposals?.some((p) => p.id === next.id)
        ? { ...turn, proposals: turn.proposals.map((p) => (p.id === next.id ? next : p)) }
        : turn
    )));
  }, []);

  const resolve = useCallback(async (proposal: AssistantProposal, confirm: boolean) => {
    if (working) return;
    setWorking(proposal.id);
    try {
      const { proposal: next } = confirm
        ? await assistantApi.confirmAction(proposal.id)
        : await assistantApi.cancelAction(proposal.id);
      replaceProposal(next);
      /*
       * The write went through `/api/assistant/…`, so the API client announced
       * a resource nothing reads. The screens behind the panel are told here
       * which module actually changed.
       */
      if (confirm && next.status === 'confirmed') dataChanged(actionResource(next.action));
    } catch (err) {
      replaceProposal({
        ...proposal,
        status: 'failed',
        error: err instanceof ApiError ? err.message : 'ثبت انجام نشد.',
      });
    } finally {
      setWorking(null);
    }
  }, [replaceProposal, working]);

  if (!visible) return null;

  const notReady = !status?.enabled || !status?.configured;

  return (
    <div className={`bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden ${workspace ? 'min-h-[65vh]' : ''}`} dir="rtl">
      <button
        type="button"
        onClick={() => { if (!workspace) setOpen((v) => !v); }}
        aria-expanded={workspace || open}
        disabled={workspace}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-gradient-to-l from-indigo-50/60 to-white border-b border-slate-100 text-right"
      >
        <span className="flex items-center gap-2">
          <span className="p-1.5 rounded-xl bg-indigo-100 text-indigo-600">
            <Bot size={16} />
          </span>
          <span>
            <span className="block font-bold text-sm text-slate-800">{workspace ? 'فضای کار هوشمند' : 'دستیار هوشمند'}</span>
            <span className="block text-[10px] text-slate-500">
              هر سوالی درباره پروژه‌ها، مالی، انبار و فعالیت‌ها بپرسید
            </span>
          </span>
        </span>
        {!workspace && <ChevronDown
          size={16}
          className={`text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />}
      </button>

      {(workspace || open) && (
        <div className={workspace ? 'grid grid-cols-1 md:grid-cols-[16rem_minmax(0,1fr)] gap-0' : ''}>
          {workspace && (
            <aside className="p-3 border-b md:border-b-0 md:border-l border-slate-200 bg-slate-50 space-y-3">
              <button type="button" disabled={busy || !!working || historyLoading} onClick={newConversation} className="w-full rounded-xl bg-indigo-600 text-white px-3 py-2 text-sm disabled:opacity-40">+ گفتگوی جدید</button>
              <input aria-label="جستجوی تاریخچه" placeholder="جستجوی گفتگوها…" value={historySearch} onChange={e => { setHistorySearch(e.target.value); setHistoryPage(1); }} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs bg-white" />
              {historyError && <p role="alert" className="text-xs text-rose-700">{historyError}</p>}
              <div className="max-h-[42vh] overflow-y-auto space-y-1">
                {conversations.map(item => (
                  <button type="button" key={item.id} disabled={busy || !!working || historyLoading} onClick={() => void openConversation(item.id)} className={`w-full text-right truncate px-3 py-2 rounded-lg text-xs disabled:opacity-40 ${item.id === conversationId ? 'bg-indigo-100 text-indigo-800 font-bold' : 'hover:bg-slate-200 text-slate-700'}`}>{item.title}</button>
                ))}
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500">
                <button type="button" disabled={historyPage <= 1} onClick={() => setHistoryPage(n => n - 1)}>قبلی</button>
                <span>{historyPage} / {Math.max(1, Math.ceil(historyTotal / 30))}</span>
                <button type="button" disabled={historyPage * 30 >= historyTotal} onClick={() => setHistoryPage(n => n + 1)}>بعدی</button>
              </div>
              {conversationId && <button type="button" disabled={busy || !!working || historyLoading} onClick={() => void deleteConversation()} className="text-xs text-rose-700 disabled:opacity-40">حذف گفتگوی فعلی</button>}
            </aside>
          )}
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
                <div className={`${workspace ? 'max-h-[60vh]' : 'max-h-[26rem]'} overflow-y-auto space-y-2.5 pl-1`}>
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

                        {/* What the assistant wants to record. Nothing yet is. */}
                        {turn.proposals?.map((proposal) => (
                          <div
                            key={proposal.id}
                            className="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-slate-800"
                          >
                            <p className="font-bold text-[11px] flex items-center gap-1.5 mb-1.5">
                              <AlertTriangle size={12} className="text-amber-600 shrink-0" />
                              {proposal.title}
                            </p>

                            <dl className="space-y-0.5 mb-1.5">
                              {proposal.lines.map((line, i) => (
                                <div key={i} className="flex gap-1.5 text-[11px] leading-5">
                                  <dt className="text-slate-500 shrink-0">{line.label}:</dt>
                                  <dd className="font-medium break-words">{line.value}</dd>
                                </div>
                              ))}
                            </dl>

                            {proposal.warnings.map((warning, i) => (
                              <p key={i} className="text-[10px] text-amber-800 leading-5">• {warning}</p>
                            ))}

                            {proposal.status === 'pending' ? (
                              <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-amber-200/70">
                                <button
                                  type="button"
                                  disabled={working === proposal.id}
                                  onClick={() => void resolve(proposal, true)}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-40 flex items-center gap-1"
                                >
                                  {working === proposal.id
                                    ? <Loader2 size={12} className="animate-spin" />
                                    : <Check size={12} />}
                                  تایید و ثبت
                                </button>
                                <button
                                  type="button"
                                  disabled={working === proposal.id}
                                  onClick={() => void resolve(proposal, false)}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-white text-[11px] font-bold disabled:opacity-40 flex items-center gap-1"
                                >
                                  <X size={12} />
                                  انصراف
                                </button>
                                <span className="text-[10px] text-slate-500 mr-auto">
                                  تا زدن این دکمه چیزی ثبت نشده است
                                </span>
                              </div>
                            ) : (
                              <p className={`mt-2 pt-2 border-t border-amber-200/70 text-[11px] font-bold ${
                                proposal.status === 'confirmed' ? 'text-emerald-700'
                                  : proposal.status === 'cancelled' ? 'text-slate-500' : 'text-rose-700'
                              }`}>
                                {proposal.status === 'confirmed'
                                  ? `ثبت شد: ${proposal.resultLabel ?? ''}`
                                  : proposal.status === 'cancelled'
                                    ? 'لغو شد؛ چیزی ثبت نشد.'
                                    : `ثبت نشد: ${proposal.error ?? 'خطای نامشخص'}`}
                              </p>
                            )}
                          </div>
                        ))}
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

              {!generalQuestion && <div className="flex flex-wrap items-center gap-1.5 mb-2" data-advisor-prompts>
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
              </div>}

              {canChooseQuestionMode && (
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <span>نوع پرسش</span>
                  <select
                    value={general ? 'general' : 'erp'}
                    onChange={(event) => setGeneral(event.target.value === 'general')}
                    disabled={busy || historyLoading}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-slate-700"
                  >
                    <option value="erp">اطلاعات ERP</option>
                    <option value="general">پرسش عمومی</option>
                  </select>
                </label>
              )}

              {workspace && (
                <div className="space-y-2">
                  {files.length > 0 && <div className="flex flex-wrap gap-2">
                    {files.map((file,i)=><span key={i} className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 rounded-lg px-2 py-1 text-xs"><Paperclip size={12}/>{file.name}<button type="button" aria-label="حذف پیوست" disabled={busy} onClick={()=>setFiles(old=>old.filter((_,n)=>n!==i))}><X size={12}/></button></span>)}
                  </div>}
                  {fileError && <p role="alert" className="text-xs text-rose-700">{fileError}</p>}
                  {documents.length > 0 && <div className="rounded-lg border border-indigo-100 bg-indigo-50 p-2 text-xs space-y-1">
                    <div className="font-semibold text-indigo-800">گفتگو درباره سند فعال</div>
                    {documents.map((doc,i)=><div key={i} className="break-all">{doc.name}{!doc.read && <span className="text-amber-700"> — {doc.problem || 'نیاز به پیوست مجدد'}</span>}</div>)}
                    <p className="text-slate-600">سوال بعدی نیز از همین سند پاسخ داده می‌شود. برای تغییر سند، فایل جدید بفرستید؛ برای کار با ERP، گفتگوی جدید بسازید.</p>
                  </div>}
                  {files.length > 0 && <p className="text-[11px] text-slate-500">فایل‌ها برای تحلیل به ارائه‌دهنده مدل ارسال می‌شوند. پس از تحلیل موفق، متن استخراج‌شده در تاریخچه خصوصی ذخیره و جایگزین سند فعال می‌شود.</p>}
                </div>
              )}
              <div className="flex items-end gap-2">
                {workspace && <label className="cursor-pointer rounded-xl border border-slate-200 px-2 py-2 text-slate-500" title="پیوست فایل">
                  <Paperclip size={16}/>
                  <input type="file" aria-label="پیوست فایل" multiple accept=".pdf,.xlsx,.xls,.xlsm,.csv,.txt,.md,.json,.xml,.html,.htm,.png,.jpg,.jpeg,.webp,.gif" className="sr-only" disabled={busy || historyLoading} onChange={e=>{
                    const selected = Array.from(e.currentTarget.files ?? []);
                    e.currentTarget.value='';
                    const problem = selected.map(assistantAttachmentProblem).find(Boolean);
                    if (problem || files.length + selected.length > MAX_ASSISTANT_ATTACHMENTS) {setFileError(problem || 'حداکثر ۳ فایل در هر پیام.');return;}
                    setFileError('');setFiles(old=>[...old,...selected]);
                    if (selected.length) setGeneral(false);
                  }}/>
                </label>}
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
                  className="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-xs resize-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none"
                />
                <button
                  type="button"
                  disabled={busy || historyLoading || (!draft.trim() && !(workspace && files.length))}
                  onClick={() => void send(draft)}
                  className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Send size={13} />
                  بپرس
                </button>
                {turns.length > 0 && (
                  <button
                    type="button"
                    disabled={busy || !!working || historyLoading}
                    onClick={() => { if (workspace) newConversation(); else { setTurns([]); setShowSteps(null); } }}
                    title={workspace ? 'گفتگوی جدید' : 'پاک کردن گفتگو'}
                    className="px-2 py-2 border border-slate-200 rounded-xl text-slate-400 hover:text-rose-600 hover:border-rose-200"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </>
          )}
          </div>
        </div>
      )}
    </div>
  );
}
