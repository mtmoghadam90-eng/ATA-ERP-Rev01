import { FINANCIAL_FOLLOW_UP_KIND, TASK_KIND_LABELS } from "../utils/salesFollowUp";
import { useState } from 'react';
import {
  CheckCircle2, ChevronDown, ChevronUp, CornerDownLeft, Inbox, ListTodo, MessageSquare, Pencil,
  Phone,
} from 'lucide-react';

import { cardDetail, hasMoreToShow } from '../utils/cardSummary';

import {
  BOARD_LANES, BoardLane, BoardSort, LANE_LABELS, MovableLane, TASK_CANCELLED,
  isMovableLane, referralLane, sortBoardCards, taskBoardLane,
} from '../utils/workBoard';
import type { WorkLoad } from '../api/tasks';
import type { ActivityJump } from '../utils/notificationJump';
import CardProjectLink from './CardProjectLink';
import CustomerInfoButton from './CustomerInfoButton';
import TaskFileLinks from './TaskFileLinks';
import type { ActivityAttachment } from '../utils/attachments';

/**
 * The three columns, over both kinds of work.
 *
 * «کارتابل ارجاعات» and «وظایف و پیگیری» asked the same question — what has
 * been given to me to do — so a person had to look in two places and remember
 * which kind of thing they were looking for. This is the one place.
 *
 * A referral is **not** copied into the tasks table: it stays its own record
 * with its own conversation thread, and `workBoard.ts` maps each kind's own
 * status onto a column. So the card knows which it is and renders the right
 * thing — a referral opens its thread, a sales follow-up opens the completion
 * form, an ordinary task gets the ordinary tick — and nothing had to be
 * reimplemented to move it here.
 */

export interface BoardTaskCard {
  kind: 'task';
  id: string;
  title: string;
  createdAt: string;
  priority?: string | null;
  status: string;
  taskKind?: string | null;
  dueDate?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  assignedTo?: string | null;
  createdBy?: string | null;
  context?: { code: string; name: string; customerName: string | null; customerId?: string | null } | null;
  /** Where the code and name lead — the project, opened. Null draws text. */
  projectJump?: ActivityJump | null;
  /**
   * What the task is *for*. On a chase this is «شرح اقدام بعدی» — the
   * instruction whoever closed the previous call left for this one — and it
   * was drawn in the list view only, so the board named the quotation and said
   * nothing about what to do with it.
   */
  description?: string | null;
  /** What the customer said, and the note about the call, once it closed. */
  followUpResult?: string | null;
  contactResult?: string | null;
  completionNote?: string | null;
  /** «در ادامهٔ وظیفهٔ …», and the files that came with it and with its «شرح اقدام». */
  previousTaskTitle?: string | null;
  attachments?: ActivityAttachment[];
  completionAttachments?: ActivityAttachment[];
}

export interface BoardReferralCard {
  kind: 'referral';
  id: string;
  title: string;
  createdAt: string;
  status: string;
  assignedTo?: string | null;
  createdBy?: string | null;
  context?: { code: string; name: string; customerName: string | null; customerId?: string | null } | null;
  /** Where the code and name lead — the project, opened. Null draws text. */
  projectJump?: ActivityJump | null;
  /**
   * «تا کی؟», where one was agreed.
   *
   * A referral had no deadline at all until now, which is why this card and
   * `sortBoardCards` both used to treat «سررسید» as a task's business — and
   * why every request sat at the end of a column ordered by it.
   */
  dueDate?: string | null;
  /** How many replies the thread already carries — a card can say «۳ پاسخ». */
  replies: number;
}

export type BoardCard = BoardTaskCard | BoardReferralCard;

interface Props {
  cards: BoardCard[];
  sort: BoardSort;
  /** Shamsi `YYYY/MM/DD`. What «در انتظار مشتری» is measured against. */
  today: string;
  /** This person's own load and limits, so the cap is visible before it bites. */
  load: WorkLoad | null;
  /** Ids currently ticked, across every column. */
  selected: Set<string>;
  onToggleSelect: (key: string) => void;
  /** Moves everything ticked into `lane`. Never «در انتظار مشتری» — see below. */
  onMove: (lane: MovableLane) => void;
  /**
   * Pressing the headline.
   *
   * On this view it means «انجام شد» for an ordinary task, because the board
   * has no per-card tick; the screen decides that through `cardPressTarget`,
   * so a referral still opens its thread and a chase its completion form.
   */
  onOpen: (card: BoardCard) => void;
  /**
   * Editing the record, which the headline no longer reaches here.
   *
   * Drawn beside the badges rather than on the headline: one gesture per
   * intent, the rule the «شرح» button already follows. Without it the board
   * would be a screen on which a date cannot be corrected — the headline is
   * the tick now, and the list view is a tab away, which is not where somebody
   * standing at a column is looking. Optional, so a caller that has no edit
   * box draws no button rather than one that does nothing.
   */
  onEdit?: (card: BoardCard) => void;
  /** Opens the project a card's code and name belong to, with its details. */
  onOpenProject?: (jump: ActivityJump) => void;
  moving: boolean;
}

/** A stable key across the two record types, since ids only collide by accident. */
export function cardKey(card: BoardCard): string {
  return `${card.kind}:${card.id}`;
}

/**
 * Which column a card is in.
 *
 * A referral answers with its status; a task answers with `taskBoardLane`,
 * which for a sales follow-up is its **due date** and not its status word — a
 * chase agreed for next Sunday is neither «to do» nor «in progress», it is
 * sitting with the customer until Sunday. That is what makes «در انتظار
 * مشتری» need no sweep: nothing is stored saying a card is there, so it leaves
 * the moment the day arrives.
 */
function laneOf(card: BoardCard, today: string): BoardLane {
  return card.kind === 'task'
    ? taskBoardLane({ status: card.status, taskKind: card.taskKind, dueDate: card.dueDate }, today)
    : referralLane(card.status);
}

const PRIORITY_CLASS: Record<string, string> = {
  'فوری': 'bg-rose-50 text-rose-700 border-rose-200',
  'بالا': 'bg-amber-50 text-amber-800 border-amber-200',
  'متوسط': 'bg-sky-50 text-sky-700 border-sky-200',
  'پایین': 'bg-slate-50 text-slate-600 border-slate-200',
};

/*
 * A column's whole appearance, in one class.
 *
 * It was `border-sky-200 bg-sky-50/40` and its two neighbours — a boundary at
 * 1.32:1 over a fill measuring 1.02:1 against the page, so the three columns
 * did not read as three regions and the cards ran down the screen in three
 * invisible gutters. The colours live in `index.css` as `--lane-*` roles that
 * both themes answer: a tinted surface written as a Tailwind utility is a
 * light value with no dark answer, which is the fault this file used to carry
 * twice over.
 */
const LANE_CLASS: Record<BoardLane, string> = {
  WAITING: 'board-lane board-lane-waiting',
  TODO: 'board-lane board-lane-todo',
  DOING: 'board-lane board-lane-doing',
  DONE: 'board-lane board-lane-done',
};

/**
 * What the column is for, where the label alone does not say it.
 *
 * «در انتظار مشتری» is the one that needs explaining: it has no move button,
 * and a column a person cannot push into is a column they will otherwise
 * assume is broken.
 */
const LANE_NOTE: Partial<Record<BoardLane, string>> = {
  WAITING: 'کارهایی که تاریخ‌شان نرسیده است. روز سررسید خودکار جابه‌جا می‌شوند: اقدام بعدی به «برای انجام» و پیگیری فروش به «در حال انجام».',
};

export default function WorkBoard({
  cards, sort, today, load, selected, onToggleSelect, onMove, onOpen, onEdit, onOpenProject, moving,
}: Props) {
  /*
   * Which cards are showing their detail. A per-card disclosure and not data,
   * so it lives here and nowhere else — and it is deliberately **not** a modal:
   * the card's title already opens the record's own form, so a pop-up here
   * would be a second overlay from the same card with nothing saying which
   * button gives which. Expanding in place also keeps the neighbouring columns
   * on screen, which is the reason a person is looking at a board rather than
   * at the list.
   */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggleExpanded = (key: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const byLane: Record<BoardLane, BoardCard[]> = { WAITING: [], TODO: [], DOING: [], DONE: [] };
  for (const card of cards) byLane[laneOf(card, today)].push(card);
  for (const lane of BOARD_LANES) byLane[lane] = sortBoardCards(byLane[lane], sort);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" dir="rtl" id="work-board">
      {BOARD_LANES.map((lane) => {
        const list = byLane[lane];

        return (
          <div
            key={lane}
            id={`work-board-lane-${lane}`}
            className={`rounded-2xl border overflow-hidden ${LANE_CLASS[lane]} flex flex-col min-h-[200px] h-[min(70dvh,760px)]`}
          >
            {/*
              The heading sits in a band of its own, closed by the column's own
              edge. The rule under it used to be `border-white/70` — white, on a
              surface that was itself 98% white.
            */}
            <div className="board-lane-head shrink-0 flex items-center justify-between gap-2 px-3 py-2">
              <div className="flex items-center gap-2">
                {/* The column's identity before its name is read. */}
                <span className="board-lane-mark w-1 h-4 rounded-full" aria-hidden="true" />
                <span className="board-lane-title text-[13px] font-extrabold">{LANE_LABELS[lane]}</span>
                {/*
                  The count, and on «در حال انجام» the limit beside it.

                  A cap nobody can see is a cap that reads as the board
                  refusing things at random — so «۵ از ۷» is drawn wherever
                  there is a maximum, and the plain count wherever there is
                  not, which is every account until somebody sets one.
                */}
                <span className="text-[10px] font-mono bg-white border border-slate-200 rounded-full px-1.5 text-slate-600">
                  {lane === 'DOING' && load?.max
                    ? `${list.length} از ${load.max}`
                    : list.length}
                </span>
              </div>

              {/*
                One button per column: «move what is ticked into this one».

                Not drag-and-drop. Dragging needs a library to work at all and
                is unusable on the phone this is read on; ticking a few cards
                and pressing a column is the same gesture, works everywhere,
                and is one request rather than one per card — which is what
                keeps a column from rearranging itself an item at a time.

                It moves in **both** directions by construction, so putting a
                finished job back into «در حال انجام» is the same press.

                **«در انتظار مشتری» has none**, and deliberately: that column
                is derived from the chase's own next-contact date, so there
                would be nothing for the press to write. A quotation is parked
                by recording its follow-up result — «موکول به تاریخ دیگر» —
                which is where the date comes from, and it leaves the column on
                its own the day it arrives. A button that appeared to work and
                changed nothing would be worse than no button, so the column
                explains itself instead.
              */}
              {isMovableLane(lane) && (
                <button
                  type="button"
                  disabled={moving || selected.size === 0}
                  onClick={() => onMove(lane)}
                  id={`work-board-move-${lane}`}
                  title={`انتقال ${selected.size} مورد انتخاب‌شده به «${LANE_LABELS[lane]}»`}
                  className="px-1.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-sky-600 hover:border-sky-300 transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 text-[10px] font-bold"
                >
                  <CornerDownLeft size={11} />
                  انتقال به اینجا
                </button>
              )}
            </div>

            <div className="p-3 flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col gap-2" tabIndex={0} role="region" aria-label={`فهرست ${LANE_LABELS[lane]}`} data-lane-scroll={lane}>
              {LANE_NOTE[lane] && (
                <p className="text-[10px] leading-relaxed text-slate-600 pb-1">{LANE_NOTE[lane]}</p>
              )}

              {list.length === 0 && (
                <p className="text-[11px] text-slate-500 py-4 text-center">موردی در این ستون نیست.</p>
              )}

              {list.map((card) => {
                const key = cardKey(card);
                const isSelected = selected.has(key);
                const cancelled = card.kind === 'task' && card.status === TASK_CANCELLED;
                /*
                  The card's two halves. A referral's headline is the message
                  itself, so its detail is that message in full and it carries
                  no blocks; a task's headline is short and everything worth
                  reading is in the blocks.
                */
                const detail = cardDetail({
                  headline: card.title,
                  description: card.kind === 'task' ? card.description : null,
                  followUpResult: card.kind === 'task' ? card.followUpResult : null,
                  contactResult: card.kind === 'task' ? card.contactResult : null,
                  completionNote: card.kind === 'task' ? card.completionNote : null,
                  isFollowUp: card.kind === 'task' && card.taskKind === 'SALES_FOLLOW_UP',
                });
                const isOpen = expanded.has(key);
                const showMore = hasMoreToShow(detail);

                return (
                  <div
                    key={key}
                    id={`work-board-card-${key}`}
                    className={`bg-white rounded-xl border p-2.5 space-y-1.5 shadow-sm transition ${
                      isSelected ? 'border-sky-500 ring-2 ring-sky-500/25' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelect(key)}
                        id={`work-board-select-${key}`}
                        className="mt-0.5 accent-sky-500"
                        aria-label="انتخاب برای انتقال"
                      />
                      {/*
                        The headline still opens the record — same gesture as
                        the list. Collapsed it is the one-line summary, so a
                        column of referrals reads as a column and not as three
                        paragraphs; expanded it is the writer's own text, line
                        breaks and all.
                      */}
                      <button
                        type="button"
                        onClick={() => onOpen(card)}
                        id={`work-board-open-${key}`}
                        className={`flex-1 text-right text-[12px] font-bold text-slate-800 leading-relaxed hover:text-sky-700 transition ${
                          isOpen ? 'whitespace-pre-line break-words' : ''
                        }`}
                      >
                        {isOpen ? card.title : detail.summary}
                      </button>
                    </div>

                    {card.kind === 'task' && (
                      <div className="pr-6">
                        <TaskFileLinks
                          compact
                          previousTaskTitle={card.previousTaskTitle}
                          attachments={card.attachments}
                          completionAttachments={card.completionAttachments}
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1 pr-6">
                      {/*
                        What kind of work it is, because the answer decides what
                        pressing the card does — reply in a thread, record what
                        the customer said, or tick it.
                      */}
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-slate-50 border-slate-200 text-slate-600 inline-flex items-center gap-1">
                        {card.kind === 'referral' ? <><Inbox size={9} /> ارجاع</>
                          : card.taskKind === 'SALES_FOLLOW_UP' ? <><Phone size={9} /> پیگیری فروش</>
                            : card.taskKind === FINANCIAL_FOLLOW_UP_KIND
                            ? <><ListTodo size={9} /> {TASK_KIND_LABELS[FINANCIAL_FOLLOW_UP_KIND]}</>
                            : <><ListTodo size={9} /> وظیفه</>}
                      </span>

                      {card.kind === 'task' && card.priority && (
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                          PRIORITY_CLASS[card.priority] ?? PRIORITY_CLASS['متوسط']
                        }`}>
                          {card.priority}
                        </span>
                      )}

                      {card.kind === 'referral' && card.replies > 0 && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-white border-slate-200 text-slate-500 inline-flex items-center gap-1">
                          <MessageSquare size={9} />
                          {card.replies} پاسخ
                        </span>
                      )}

                      {/*
                        A cancelled task is finished work and belongs in the last
                        column, but it is not the same as done — so it is marked
                        rather than given a column nobody asked for.
                      */}
                      {cancelled && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-rose-50 border-rose-200 text-rose-700">
                          کنسل شده
                        </span>
                      )}

                      {/*
                        The press that shows the rest.

                        Drawn only when there *is* a rest: a button that expands
                        to what is already on the card teaches the reader that
                        it says nothing, and then they stop pressing it on the
                        cards where it says something. It sits with the badges
                        because it belongs to the card and not to the record —
                        opening the record is the title, one row above.
                      */}
                      {showMore && (
                        <button
                          type="button"
                          onClick={() => toggleExpanded(key)}
                          id={`work-board-detail-${key}`}
                          aria-expanded={isOpen}
                          title={isOpen ? 'بستن شرح' : 'نمایش شرح کامل'}
                          className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-white border-slate-200 text-slate-600 hover:text-sky-600 hover:border-sky-300 transition inline-flex items-center gap-1"
                        >
                          {isOpen ? <ChevronUp size={9} /> : <ChevronDown size={9} />}
                          {isOpen ? 'بستن' : 'شرح'}
                        </button>
                      )}

                      {/*
                        The way back to the record, for a task only.

                        A referral has no edit box here — it is answered in its
                        own thread, which the headline still opens — so drawing
                        one on it would be a control that opens the wrong form.
                      */}
                      {onEdit && card.kind === 'task' && (
                        <button
                          type="button"
                          onClick={() => onEdit(card)}
                          id={`work-board-edit-${key}`}
                          title="ویرایش وظیفه"
                          className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-white border-slate-200 text-slate-600 hover:text-sky-600 hover:border-sky-300 transition inline-flex items-center gap-1"
                        >
                          <Pencil size={9} />
                          ویرایش
                        </button>
                      )}
                    </div>

                    {/*
                      Everything the headline does not say, in reading order:
                      what this is for, then — on a chase that has closed — what
                      the customer said and the note about the call. Each is
                      `whitespace-pre-line`, because the line breaks are the
                      writer's own, and a blank field is left out rather than
                      given an empty heading.
                    */}
                    {isOpen && detail.blocks.length > 0 && (
                      <div className="pr-6 space-y-1.5">
                        {detail.blocks.map((block) => (
                          <div
                            key={block.label}
                            className={block.tone === 'done'
                              ? 'rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5'
                              : ''}
                          >
                            <span className={`block text-[9px] font-bold mb-0.5 ${
                              block.tone === 'done' ? 'text-emerald-700' : 'text-slate-400'
                            }`}>
                              {block.label}
                            </span>
                            <p className="text-[11px] text-slate-600 break-words whitespace-pre-line leading-relaxed">
                              {block.body}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {card.context && (card.context.code || card.context.customerName) && (
                      <div className="pr-6 text-[10px] text-sky-700 flex flex-wrap items-center gap-1">
                        <CardProjectLink
                          code={card.context.code}
                          name={card.context.name}
                          jump={card.projectJump}
                          onOpen={onOpenProject}
                        />
                        {card.context.customerName && (
                          <span className="text-slate-500">— <CustomerInfoButton customerId={card.context.customerId} name={card.context.customerName} /></span>
                        )}
                      </div>
                    )}

                    <div className="pr-6 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400 font-mono">
                      {/*
                        The deadline, for **either** kind of card.
                        It used to be drawn for a task alone, because a referral
                        had none to draw; now that a request carries one, the
                        card that sorts by it has to say what it sorted on.
                      */}
                      {card.dueDate && <span>سررسید: {card.dueDate}</span>}
                      {/* The two facts the board records: when it started, when it closed. */}
                      {card.kind === 'task' && card.startedAt && <span>شروع: {card.startedAt}</span>}
                      {card.kind === 'task' && card.completedAt && (
                        <span className="text-emerald-600 inline-flex items-center gap-0.5">
                          <CheckCircle2 size={9} /> {card.completedAt}
                        </span>
                      )}
                      <span className="font-sans">مسئول: {card.assignedTo || '—'}</span>
                      <span className="font-sans">ارجاع‌دهنده: {card.createdBy || 'سیستم'}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
