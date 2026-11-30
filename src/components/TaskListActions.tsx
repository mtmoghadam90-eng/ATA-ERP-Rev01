import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { inboxApi } from '../api/inbox';
import { tasksApi, type WorkLoad } from '../api/tasks';
import { FOLLOW_UP_KIND } from '../utils/salesFollowUp';
import {
  isMovableLane, LANE_LABELS, MOVABLE_LANES, REFERRAL_DONE, TASK_CANCELLED, TASK_DONE,
} from '../utils/workBoard';
import { cardKey, type BoardCard } from './WorkBoard';
import ConfirmModal from './ConfirmModal';

interface Props {
  selected: BoardCard[];
  visibleCount: number;
  priorities: readonly string[];
  canDelete: (id: string) => boolean;
  selectVisible: () => void;
  clearSelection: () => void;
  release: (keys: Set<string>) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  loading: boolean;
  onChanged: (load?: WorkLoad) => void;
}

const buttonClass = 'rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-50';

export default function TaskListActions({
  selected, visibleCount, priorities, canDelete, selectVisible, clearSelection, release,
  busy, setBusy, loading, onChanged,
}: Props) {
  const [action, setAction] = useState('');
  const [deleteTargets, setDeleteTargets] = useState<BoardCard[] | null>(null);
  const [report, setReport] = useState<string[]>([]);
  const [progress, setProgress] = useState('');
  const disabled = busy || loading;
  const deletable = selected.filter((card) => card.kind === 'task' && canDelete(card.id));
  const hasSalesFollowUp = deleteTargets?.some((card) => card.kind === 'task' && card.taskKind === FOLLOW_UP_KIND);

  const apply = async (choice: string, cards: BoardCard[]) => {
    if (disabled || cards.length === 0) return;
    const priority = choice.startsWith('priority:') ? choice.slice('priority:'.length) : null;
    if (!isMovableLane(choice) && choice !== 'delete' && (priority === null || !priorities.includes(priority))) return;

    setBusy(true);
    setReport([]);
    setProgress('');
    try {
      if (isMovableLane(choice) && choice !== 'DONE') {
        const result = await tasksApi.moveToLane(choice, {
          taskIds: cards.filter((card) => card.kind === 'task').map((card) => card.id),
          referralIds: cards.filter((card) => card.kind === 'referral').map((card) => card.id),
        });
        const unchanged = cards.length - result.moved - result.refused;
        setReport([
          `${result.moved} مورد منتقل شد، ${unchanged} مورد بدون تغییر و ${result.refused} مورد ناموفق.`,
          ...result.reasons,
        ]);
        release(new Set(cards.map(cardKey)));
        onChanged(result.topUp);
        return;
      }

      const reasons = new Set<string>();
      const processed = new Set<string>();
      let changed = 0, failed = 0, unchanged = 0;
      for (const [index, card] of cards.entries()) {
        setProgress(`در حال پردازش ${index + 1} از ${cards.length}`);
        let skip = false;
        if (choice === 'DONE') {
          skip = card.status === TASK_DONE;
          if (card.kind === 'task' && !skip) {
            if (card.status === TASK_CANCELLED) {
              skip = true;
              reasons.add('وظیفهٔ لغوشده را ابتدا به جریان کار برگردانید.');
            } else if (card.taskKind === FOLLOW_UP_KIND) {
              skip = true;
              reasons.add('برای اتمام پیگیری فروش، نتیجه را در فرم همان پیگیری ثبت کنید.');
            }
          }
        } else if (priority !== null) {
          skip = card.kind === 'referral' || card.priority === priority;
          if (card.kind === 'referral') reasons.add('تغییر اولویت برای وظیفه‌ها در دسترس است.');
        }
        if (skip) {
          unchanged++;
          processed.add(cardKey(card));
          continue;
        }
        try {
          if (choice === 'delete') await tasksApi.remove(card.id);
          else if (priority !== null) await tasksApi.update(card.id, { priority });
          else if (card.kind === 'referral') await inboxApi.setReferralStatus(card.id, REFERRAL_DONE);
          // Use normal task completion to record the history and run its workflow.
          else await tasksApi.update(card.id, { status: TASK_DONE });
          changed++;
          processed.add(cardKey(card));
        } catch (err) {
          failed++;
          reasons.add(err instanceof Error ? err.message : 'انجام عملیات ممکن نشد.');
        }
      }
      release(processed);
      const verb = choice === 'delete' ? 'حذف شد' : 'به‌روزرسانی شد';
      setReport([`${changed} مورد ${verb}، ${unchanged} مورد بدون تغییر و ${failed} مورد ناموفق.`, ...reasons]);
      if (changed || failed) onChanged();
    } catch (err) {
      setReport([err instanceof Error ? err.message : 'انجام عملیات گروهی ممکن نشد.']);
      onChanged();
    } finally {
      setProgress('');
      setBusy(false);
    }
  };

  if (!visibleCount && !report.length && !busy) return null;

  return (
    <section data-task-list-actions className="sticky top-2 z-20 rounded-xl border border-sky-100 bg-white p-3 space-y-2 shadow-sm" aria-label="اقدامات گروهی فهرست">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-700" aria-live="polite">
          {selected.length} مورد انتخاب شده
        </span>
        <button type="button" className={buttonClass} onClick={selectVisible}
          disabled={disabled || !visibleCount || selected.length === visibleCount}>انتخاب همهٔ موارد نمایش‌داده‌شده</button>
        {selected.length > 0 && <button type="button" className={buttonClass} onClick={clearSelection} disabled={disabled}>لغو انتخاب</button>}
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={action} onChange={(event) => { setAction(event.target.value); setReport([]); }}
            aria-label="اقدام گروهی" disabled={disabled} className={buttonClass}>
            <option value="">اقدام گروهی را انتخاب کنید</option>
            <optgroup label="تغییر وضعیت">
              {MOVABLE_LANES.map((lane) => <option key={lane} value={lane}>{LANE_LABELS[lane]}</option>)}
            </optgroup>
            {priorities.length > 0 && (
              <optgroup label="تغییر اولویت وظیفه‌ها">
                {priorities.map((priority) => <option key={priority} value={`priority:${priority}`}>{priority}</option>)}
              </optgroup>
            )}
          </select>
          <button type="button" disabled={disabled || !action}
            onClick={() => void apply(action, selected)}
            className="rounded-lg bg-sky-600 text-white px-3 py-1.5 text-xs font-bold disabled:opacity-50">اعمال</button>
          <button type="button" disabled={disabled || deletable.length === 0}
            onClick={() => setDeleteTargets(deletable)}
            className={`${buttonClass} text-rose-700 inline-flex items-center gap-1`}
            title="حذف وظیفه‌های دارای مجوز">
            <Trash2 size={14} /> حذف وظیفه‌ها ({deletable.length})
          </button>
        </div>
      )}
      {(busy || report.length > 0) && (
        <div className="flex items-start justify-between gap-2">
          <div role="status" className="text-xs leading-relaxed text-slate-700 max-h-24 overflow-y-auto">
            {busy ? (progress || 'در حال اعمال تغییرات…') : report.map((line) => <p key={line}>{line}</p>)}
          </div>
          {!busy && <button type="button" onClick={() => setReport([])} className="shrink-0 text-xs text-slate-500 hover:text-slate-700">بستن نتیجه</button>}
        </div>
      )}
      <ConfirmModal
        isOpen={!!deleteTargets}
        onClose={() => setDeleteTargets(null)}
        onConfirm={() => { if (deleteTargets) void apply('delete', deleteTargets); }}
        title="حذف گروهی وظیفه‌ها"
        message={`${deleteTargets?.length ?? 0} وظیفه و سابقهٔ آن‌ها حذف می‌شوند. حذف قابل بازگشت نیست.`}
      >
        {hasSalesFollowUp && (
          <p className="mt-3 text-xs text-amber-800">
            انتخاب شما پیگیری فروش هم دارد. با حذف آن، نتیجهٔ پیگیری پاک می‌شود و ممکن است پیش‌فاکتور بدون اقدام بعدی بماند.
          </p>
        )}
      </ConfirmModal>
    </section>
  );
}
