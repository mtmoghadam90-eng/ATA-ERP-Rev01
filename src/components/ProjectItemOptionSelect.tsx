import { useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { projectsApi } from '../api/projects';
import { dataChanged } from '../api/liveData';
import { matchKnownCategory } from '../utils/productCategories';
import { PROJECT_ITEM_OPTION_FIELDS, projectItemOptionName, type ProjectItemOption } from '../utils/projectItemOptions';

const inputClass = 'w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-700 focus:ring-1 focus:ring-sky-500';

export default function ProjectItemOptionSelect({
  kind, value, options, onChange, onAdded, suggestion, required = false,
}: {
  kind: ProjectItemOption;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  onAdded: (value: string) => void;
  suggestion?: string;
  required?: boolean;
}) {
  const id = useId();
  const { label, maxLength } = PROJECT_ITEM_OPTION_FIELDS[kind];
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const proposed = !value ? suggestion : undefined;
  const existing = proposed ? matchKnownCategory(proposed, options) : null;

  const open = () => {
    setError('');
    setDraft(proposed ?? '');
  };

  const add = async () => {
    const name = projectItemOptionName(kind, draft);
    if (!name || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await projectsApi.addItemOption(kind, name);
      onAdded(result.value);
      setDraft(null);
      dataChanged('settings');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'افزودن گزینه ممکن نشد.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-[10px] font-bold text-slate-600">{label}{required && ' *'}</label>
      <div className="flex items-center gap-1">
        <select id={id} data-project-item-category={kind === 'category' ? '' : undefined}
          value={value} required={required} onChange={event => onChange(event.target.value)} className={inputClass}>
          <option value="">انتخاب {label}</option>
          {value && !options.includes(value) && <option value={value} disabled>{value}</option>}
          {options.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
        <button type="button" onClick={open} aria-label={`افزودن ${label}`} aria-expanded={draft !== null}
          title={`افزودن ${label}`} disabled={busy}
          className="shrink-0 rounded-lg border border-sky-200 bg-sky-50 p-2 text-sky-700 hover:bg-sky-100 disabled:opacity-50">
          <Plus size={15}/>
        </button>
      </div>
      {proposed && draft === null && (
        <div className="rounded-lg bg-amber-50 p-2 text-[11px] leading-5 text-amber-900">
          <p className="break-words">پیشنهاد ایجنت <bdi className="font-semibold">{proposed}</bdi></p>
          <button type="button" className="font-bold underline" onClick={existing ? () => onChange(existing) : open}>
            {existing ? 'انتخاب این گزینه' : 'بررسی و افزودن'}
          </button>
        </div>
      )}
      {draft !== null && (
        <div className="space-y-1.5 rounded-lg border border-sky-100 bg-sky-50 p-2">
          <input autoFocus aria-label={`نام ${label} جدید`} value={draft} maxLength={maxLength} disabled={busy}
            onChange={event => setDraft(event.target.value)} className={inputClass}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void add(); }
            }}/>
          <p className="text-[10px] text-slate-600">این گزینه به فهرست مشترک اضافه می‌شود.</p>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <button type="button" disabled={busy || !projectItemOptionName(kind, draft)} onClick={() => void add()}
              className="rounded-lg bg-sky-600 px-2 py-1 text-white disabled:opacity-50">
              {busy ? 'در حال ثبت…' : 'تأیید و افزودن'}
            </button>
            <button type="button" disabled={busy} onClick={() => { setDraft(null); setError(''); }}
              className="rounded-lg px-2 py-1 text-slate-700">انصراف</button>
          </div>
          {error && <p role="alert" className="text-[11px] text-rose-700">{error}</p>}
        </div>
      )}
    </div>
  );
}
