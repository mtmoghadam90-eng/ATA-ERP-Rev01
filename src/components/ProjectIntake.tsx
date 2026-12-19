import { uploadFile } from "../imageUtils";
import type { IntakeHistory } from "../utils/projectIntake";
import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Paperclip, Send, X } from 'lucide-react';
import { assistantApi } from '../api/assistant';
import { ApiError } from '../api/client';
import type { CustomerRow } from '../api/customers';
import { useEntitySearch } from '../api/useEntitySearch';
import type { Customer, ERPSettings } from '../types';
import { buildCustomerOptions } from '../utils/customerLabel';
import { assistantAttachmentProblem, MAX_ASSISTANT_ATTACHMENTS } from '../utils/assistantAttachments';
import type { AssistantDocumentMemory } from '../utils/assistantDocumentMemory';
import AssistantMarkdown from './AssistantMarkdown';
import ProjectItemOptionSelect from './ProjectItemOptionSelect';
import type { ProjectItemOption } from '../utils/projectItemOptions';
import type { IntakeMessage, ProjectDraft, RequestedEquipment } from '../utils/projectIntake';
import type { IntakeCustomerType } from "../utils/intakeCustomers";
import ProjectIntakeCustomers from "./ProjectIntakeCustomers";

type Fields = Pick<ProjectDraft, 'name' | 'description' | 'customerInquiryNumber'>;
interface Props {
  current: Fields & { customerId: string; itemCount: number };
  categories: string[];
  equipment: string[];
  onOptionAdded?: (kind: ProjectItemOption, value: string) => void;
  customerRegistration?: {
    settings: ERPSettings; currentBuyer?: CustomerRow;
    onSaved: (buyer: CustomerRow, person?: CustomerRow) => void;
    onManual: (type?: IntakeCustomerType) => void;
  };
  projectId?: string;
  history?: IntakeHistory;
  onApply: (values: Partial<Fields>, items: RequestedEquipment[] | undefined, customer: CustomerRow | undefined, history: IntakeHistory, uploads: { name: string; size: number; url: string }[]) => void;
}
const labels = { name: 'عنوان پروژه', customerInquiryNumber: 'شماره استعلام مشتری', description: 'شرح درخواست' };
const field = 'min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs';
const emptyPrompt = 'درخواست پیوست را برای ایجاد پروژه بررسی کن.';

export default function ProjectIntake({ projectId, history, current, categories, equipment, onOptionAdded, customerRegistration, onApply }: Props) {
  const [messages, setMessages] = useState<IntakeMessage[]>(history?.messages ?? []);
  const [revision, setRevision] = useState(history?.revision ?? 0);
  const [loading, setLoading] = useState(!!projectId && !history);
  const [originals, setOriginals] = useState<File[]>([]);
  const uploaded = useRef(new Map<File, string>());
  useEffect(() => {
    if (!projectId || history) return;
    let active = true;
    void assistantApi.intakeHistory(projectId).then(saved => {
      if (active) { setMessages(saved.messages); setRevision(saved.revision); setLoading(false); }
    }).catch(() => { if (active) setError("بارگذاری سابقه انجام نشد. فرم را دوباره باز کنید."); });
    return () => { active = false; };
  }, [projectId, history]);
  const [question, setQuestion] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [documentMemory, setDocumentMemory] = useState<AssistantDocumentMemory>();
  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  const [replace, setReplace] = useState<Record<string, boolean>>({});
  const [addedOptions, setAddedOptions] = useState<Record<ProjectItemOption, string[]>>({ category: [], equipmentType: [] });
  const categoryOptions = [...new Set([...categories, ...addedOptions.category])];
  const equipmentOptions = [...new Set([...equipment, ...addedOptions.equipmentType])];
  const [buyer, setBuyer] = useState<CustomerRow>();
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const latest = useRef<HTMLDivElement>(null);
  const customers = useEntitySearch<CustomerRow>({
    path: '/api/customers', getLabel: row => row.companyName,
    enabled: !!draft && !current.customerId && !applied,
  });
  useEffect(() => { latest.current?.scrollIntoView({ block: 'start' }); }, [messages]);
  const addFiles = (selected: File[]) => {
    const problem = selected.map(assistantAttachmentProblem).find(Boolean);
    if (problem || files.length + selected.length > MAX_ASSISTANT_ATTACHMENTS) {
      setError(problem || 'حداکثر ۳ فایل برای بررسی انتخاب کنید.');
      return;
    }
    setFiles([...files, ...selected]);
    setError('');
  };
  const send = async () => {
    if (loading || pending.current || (!question.trim() && !files.length)) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const text = question.trim() || emptyPrompt;
      const answer = await assistantApi.reviewProject(text, messages, draft, files, documentMemory?.id, projectId);
      if (answer.ok || answer.documentMemory) setOriginals(old => [...new Set([...old, ...files])]);
      if (answer.documentMemory) {
        setDocumentMemory(answer.documentMemory);
        setFiles([]);
      }
      if ('error' in answer) {
        setError(answer.error);
        if (answer.documentMemory && !question.trim()) setQuestion(text);
        return;
      }
      setFiles([]);
      setMessages(old => [...old, { question: text, reply: answer.reply }]);
      setQuestion('');
      setDraft(answer.draft);
      setReplace({});
      setApplied(false);
      if (draft?.customerName !== answer.draft.customerName) {
        setBuyer(undefined);
        customers.setTerm(answer.draft.customerName);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ارتباط با دستیار برقرار نشد. دوباره تلاش کنید.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const newConversation = () => {
    setOriginals([]);
    setMessages([]);
    setQuestion('');
    setFiles([]);
    setDocumentMemory(undefined);
    setDraft(null);
    setBuyer(undefined);
    setReplace({});
    setApplied(false);
    setError('');
  };

  const updateItem = (target: RequestedEquipment, patch: Partial<RequestedEquipment>) => {
    setDraft(currentDraft => currentDraft && ({
      ...currentDraft, items: currentDraft.items.map(row => row === target ? { ...row, ...patch } : row),
    }));
  };
  const setItemOption = (item: RequestedEquipment, kind: ProjectItemOption, value: string) => {
    const proposal = kind === 'category' ? 'proposedCategory' : 'proposedEquipmentType';
    updateItem(item, { [kind]: value, [proposal]: undefined });
  };
  const addItemOption = (item: RequestedEquipment, kind: ProjectItemOption, value: string) => {
    setAddedOptions(current => current[kind].includes(value) ? current : { ...current, [kind]: [...current[kind], value] });
    onOptionAdded?.(kind, value);
    setItemOption(item, kind, value);
  };
  const entries = (Object.keys(labels) as (keyof Fields)[]).filter(key => draft?.[key] && draft[key] !== current[key]);
  const values = Object.fromEntries(entries.filter(key => !current[key] || replace[key]).map(key => [key, draft![key]]));
  const useRows = !!draft?.items.length && (!current.itemCount || replace.items);
  const incomplete = useRows && draft.items.some(item => !item.quantity || !item.equipmentType || (categoryOptions.length && !item.category) || item.proposedCategory || item.proposedEquipmentType);
  const canApply = !incomplete && (originals.length > 0 || messages.length > 0 || Object.keys(values).length > 0 || useRows || (!!buyer && !current.customerId));
  const transfer = async () => {
    if (pending.current || !draft || !canApply) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const uploads = [];
      for (const file of originals) {
        const url = uploaded.current.get(file) || await uploadFile(file);
        if (!url) throw new Error("بارگذاری فایل ناموفق بود.");
        uploaded.current.set(file, url);
        uploads.push({ name: file.name, size: file.size, url });
      }
      setApplied(true);
      onApply(values, useRows ? draft.items : undefined, current.customerId ? undefined : buyer, { messages, revision }, uploads);
      setOriginals([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "انتقال فایل انجام نشد. دوباره تلاش کنید.");
    } finally { pending.current = false; setBusy(false); }
  };
  const overwrite = (key: string, label: string) => (
    <label className="flex items-center gap-2 text-amber-800">
      <input type="checkbox" checked={!!replace[key]} onChange={e => setReplace({ ...replace, [key]: e.target.checked })}/>
      {label}
    </label>
  );
  return (
    <div className="flex h-full flex-col text-right text-xs leading-6">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {!messages.length && !documentMemory && <p className="rounded-xl bg-indigo-50 p-3 text-indigo-800">
          متن، تصویر یا فایل درخواست مشتری را بفرستید و سؤال‌های بعدی را در همین گفتگو بپرسید.
        </p>}
        {(messages.length > 0 || documentMemory || error) && (
          <button type="button" disabled={busy} onClick={newConversation} className="rounded-lg border border-slate-200 px-2 text-indigo-700 disabled:opacity-50">
            گفتگوی جدید
          </button>
        )}
        {messages.map((message, i) => (
          <div key={i} ref={i === messages.length - 1 ? latest : undefined} className="space-y-2 whitespace-pre-wrap break-words">
            <p className="ml-6 rounded-xl bg-slate-100 p-3" dir="auto">{message.question}</p>
            <div className="mr-6 rounded-xl bg-indigo-50 p-3"><AssistantMarkdown text={message.reply}/></div>
          </div>
        ))}
        {applied && <p className="text-emerald-700">اطلاعات به فرم منتقل شد. ثبت نهایی با دکمهٔ «ایجاد پروژه» است.</p>}
        {draft && !applied && <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-xl border border-indigo-200 p-3">
          <legend className="px-1 font-bold text-indigo-800">پیش‌نویس پروژه</legend>
          {entries.map(key => <div key={key}>
            <b>{labels[key]}</b>
            <p className="whitespace-pre-wrap break-words" dir="auto">{draft[key]}</p>
            {current[key] && overwrite(key, 'جایگزین مقدار فعلی فرم شود')}
          </div>)}
          <div className="space-y-1">
            <b>مشتری پیشنهادی</b> {draft.customerName || 'مشخص نشده'}
            {current.customerId ? <p>مشتری انتخاب‌شده در فرم حفظ می‌شود.</p> : <>
              <input aria-label="جستجوی مشتری" placeholder="جستجوی مشتری…" className={field} value={customers.term}
                onChange={e => { customers.setTerm(e.target.value); setBuyer(undefined); }}/>
              <select aria-label="تأیید مشتری" className={field} value={buyer?.id ?? ''} disabled={customers.loading}
                onChange={e => setBuyer(customers.matches.find(c => c.id === e.target.value))}>
                <option value="">{customers.loading ? 'در حال جستجو…' : 'انتخاب مشتری در فرم پروژه'}</option>
                {buildCustomerOptions(customers.matches as unknown as Customer[]).map(c =>
                  <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
              {customers.error && <p className="text-amber-700">{customers.error}</p>}
            </>}
            {customerRegistration && (!current.customerId || customerRegistration.currentBuyer) &&
              <ProjectIntakeCustomers key={messages.length} draft={draft.customerDetails} nameHint={draft.customerName}
                settings={customerRegistration.settings} projectId={projectId} buyer={buyer} lockedBuyer={customerRegistration.currentBuyer}
                onSaved={(customer, person) => {
                  setBuyer(customer);
                  customers.include(customer);
                  customerRegistration.onSaved(customer, person);
                }}
                onManual={customerRegistration.onManual}/>}
          </div>
          {draft.items.length > 0 && <div className="space-y-2">
            <b>اقلام درخواستی ({draft.items.length})</b>
            {current.itemCount > 0 && overwrite('items', `جایگزین هر ${current.itemCount} ردیف فعلی فرم شود`)}
            {draft.items.map((item, i) => <div key={i} className="space-y-1 rounded-lg bg-slate-50 p-2">
              <p className="break-words">ردیف {i+1} · تگ <bdi>{item.tagNumber || '—'}</bdi> · سایز <bdi>{item.size || '—'}</bdi></p>
              <div className="grid grid-cols-2 items-start gap-2">
                <ProjectItemOptionSelect kind="category" options={categoryOptions} value={item.category}
                  suggestion={item.proposedCategory}
                  onChange={value => setItemOption(item, 'category', value)}
                  onAdded={value => addItemOption(item, 'category', value)}/>
                <ProjectItemOptionSelect kind="equipmentType" options={equipmentOptions} value={item.equipmentType}
                  suggestion={item.proposedEquipmentType}
                  onChange={value => setItemOption(item, 'equipmentType', value)}
                  onAdded={value => addItemOption(item, 'equipmentType', value)}/>
                <label className="col-span-2 flex items-center gap-2">
                  <span className="text-[10px] font-bold text-slate-600">تعداد</span>
                  <input type="number" min="1" className={field + ' max-w-24'} value={item.quantity ?? ''}
                    onChange={event => {
                      const n = Number(event.target.value);
                      updateItem(item, { quantity: Number.isSafeInteger(n) && n > 0 && n < 1e15 ? n : null });
                    }}/>
                </label>
              </div>
              {item.requirement && <div className="space-y-1">
                <textarea className={field} aria-label="مشخصات درخواستی" value={item.requirement.specs}
                  onChange={e => updateItem(item, { requirement: { ...item.requirement!, specs: e.target.value } })}/>
                {item.requirement.sources.map((s,i) => <p key={i}>{s.field} · {s.file} · {s.location}</p>)}
                <textarea className={field} aria-label="موارد باز" placeholder="موارد باز، هر مورد در یک خط" value={item.requirement.issues.join('\n')}
                  onChange={e => updateItem(item, { requirement: { ...item.requirement!, issues: e.target.value.split('\n') } })}/>
              </div>}
            </div>)}
            {incomplete && <p className="text-amber-800">دسته، نوع تجهیز و تعداد را تکمیل کنید یا در گفتگو توضیح دهید.</p>}
          </div>}
          <button type="button" disabled={!canApply} className="flex w-full items-center justify-center gap-1 rounded-xl bg-emerald-600 p-2 font-bold text-white disabled:opacity-40"
            onClick={() => void transfer()}>
            <Check size={15}/> انتقال به فرم پروژه
          </button>
          <p className="text-slate-500">پس از بازبینی فرم، با «ایجاد پروژه» ثبت کنید.</p>
        </fieldset>}
      </div>
      <div className="max-h-[45dvh] shrink-0 space-y-2 overflow-y-auto border-t border-slate-200 p-3">
        {files.map((f, i) => <button key={i} disabled={busy} type="button" className="ml-2 inline-flex max-w-full items-center gap-1 rounded-lg bg-slate-100 px-2"
          onClick={() => { setFiles(old => old.filter((_, n) => n !== i)); setError(''); }} title="حذف پیوست"><span className="truncate">{f.name}</span><X size={13}/></button>)}
        {loading && <p>در حال دریافت سابقه…</p>}
        {!!originals.length && <p>با انتقال به فرم، {originals.length} فایل هم به پروژه پیوست می‌شود.</p>}
        {documentMemory && <p className="break-words text-[11px] text-indigo-700">فایل‌های همین گفتگو <bdi>{documentMemory.files.join('، ')}</bdi></p>}
        {error && <p role="alert" className="whitespace-pre-wrap text-rose-700">{error}</p>}
        <div className="flex items-end gap-2">
          <label className="cursor-pointer rounded-xl border border-slate-200 p-2.5 text-slate-600" title="پیوست فایل">
            <Paperclip size={16}/>
            <input type="file" multiple className="sr-only" aria-label="پیوست درخواست" disabled={busy}
              accept=".pdf,.xlsx,.xls,.xlsm,.csv,.txt,.md,.json,.xml,.html,.htm,.png,.jpg,.jpeg,.webp,.gif"
              onChange={e => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }}/>
          </label>
          <textarea className={field} rows={2} maxLength={8000} aria-label="درخواست مشتری" disabled={busy}
            placeholder="متن درخواست یا توضیحات تکمیلی…" value={question} onChange={e => setQuestion(e.target.value)}
            onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(Array.from(e.clipboardData.files)); } }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}/>
          <button type="button" onClick={() => void send()} disabled={loading || busy || (!question.trim() && !files.length)}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-white disabled:opacity-40">
            {busy ? <Loader2 size={15} className="animate-spin"/> : <Send size={15}/>} {busy ? 'بررسی…' : 'ارسال'}
          </button>
        </div>
      </div>
    </div>
  );
}
