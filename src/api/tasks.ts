import type { MovableLane } from "../utils/workBoard";
import { ListResponse, api } from "./client";
import type { Task } from "../types";
import type { ContactResultSummary } from "../utils/contactResults";
import { parseAttachmentList, type ActivityAttachment } from "../utils/attachments";
import type { HandoffMode } from "../utils/taskHandoff";

/**
 * How much work this person is holding, and what they are held to.
 *
 * Travels back from every move so the board can draw «۳ از ۵» on «در حال
 * انجام» — a cap nobody can see is a cap that reads as the board refusing
 * things at random. Nulls are «no limit», which is every account until
 * somebody types a number into the users screen.
 */
export interface WorkLoad {
  /** How many cards were pulled up to reach the floor, if any. */
  promoted: number;
  active: number;
  min: number | null;
  max: number | null;
}

/**
 * Task endpoints.
 *
 * Scoped by assignment: a user without the tasks permission sees the tasks
 * assigned to them, which is the whole module for that user. "Overdue" is a
 * date comparison in the query, not a filter applied after the page arrives.
 */

export interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  priority: string;
  status: string;
  relatedToType: string | null;
  relatedToId: string | null;
  relatedToName: string | null;
  /** Who raised it. Half of who may see it; null on rows written before it. */
  createdByUserId: string | null;
  createdByName: string | null;
  /** When the work was picked up. Null until it leaves «برای انجام». */
  startedAtJalali?: string | null;
  /** When it closed. Cleared if the card is moved back out of «انجام شده». */
  completedAtJalali?: string | null;
  /** GENERAL | SALES_FOLLOW_UP — what pressing the card on the board does. */
  taskKind?: string | null;
  /** What the customer said, and the note about the call that closed this. */
  followUpResult?: string | null;
  completionNote?: string | null;
  /** What a call to a customer came to (`src/utils/contactResults.ts`). */
  contactResult?: string | null;
  /** Files handed over with the task, and files attached to «شرح اقدام» (JSON lists). */
  attachments?: string | null;
  completionAttachments?: string | null;
  /** The task this one continues («در ادامهٔ وظیفه»), and its title. */
  previousTaskId?: string | null;
  previousTaskTitle?: string | null;
  /**
   * The job behind the task, resolved on the server.
   *
   * `relatedToName` is one string the browser looked up in a picker's current
   * matches when the task was saved; this is the project as it is now, with the
   * customer behind it, and it is there for a task on a proforma too — a sales
   * follow-up names a quotation, and the person reading their list wants to
   * know whose job it is.
   */
  relatedProject: {
    id: string; code: string; name: string; customerName: string | null;
    customerId?: string | null;
  } | null;
  dueDate: string | null;
  dueDateJalali: string | null;
  /** Whether the deadline was left to the assignee to name. */
  dueDateByAssignee: boolean;
  assignedToUserId: string | null;
  assignedToName: string | null;
  reminderEnabled: boolean;
  reminderDateJalali: string | null;
  reminderTime: string | null;
  /** The series, its end, and the occurrence already answered. */
  reminderRepeat: string | null;
  reminderAnchor: string | null;
  reminderRepeatUntilJalali: string | null;
  reminderAckedFor: string | null;
  createdAt: string;
  /** The task card draws a custom-fields block from these. */
  customValues: string | null;
}

/** «ساخت وظیفهٔ تماس گروهی» — see `bulkCallTaskService.ts`. */
export interface BulkCallResult {
  created: number;
  firstDate: string | null;
  lastDate: string | null;
  assignedToName: string;
  skippedOpen: string[];
  skippedMissing: number;
}

/** «گزارش نتیجه تماس‌ها» — see `contactResultService.ts`. */
export interface ContactResultReport {
  summary: ContactResultSummary;
  truncated: boolean;
  listedTotal: number;
  rows: {
    id: string; title: string; customerId: string | null; customerName: string;
    assignedToName: string; contactResult: string | null;
    completionNote: string | null; completedAtJalali: string | null;
  }[];
}

export interface TaskSummary {
  byStatus: { status: string; count: number }[];
  total: number;
  /**
   * On this person's plate **now**: not finished, and not parked in «در انتظار
   * مشتری».
   *
   * Derived on the server through the board's own `onPlateWhere`, because the
   * parked column is a date comparison and not a status — no fold over
   * `byStatus` can subtract it.
   */
  open: number;
  overdue: number;
  dueToday: number;
}

export interface TaskWriteInput {
  title?: string;
  /**
   * Settled at creation and ignored on an edit, since a task's kind decides
   * which column it is drawn in. The server refuses «SALES_FOLLOW_UP» here — a
   * chase is raised through `reactivateFollowUp`, which owns its rules.
   */
  taskKind?: string | null;
  description?: string | null;
  relatedToType?: string | null;
  relatedToId?: string | null;
  relatedToName?: string | null;
  priority?: string;
  status?: string;
  dueDate?: string | null;
  dueDateByAssignee?: boolean;
  assignedToUserId?: string | null;
  assignedToName?: string | null;
  reminderEnabled?: boolean;
  reminderDate?: string | null;
  reminderTime?: string | null;
  reminderRepeat?: string | null;
  reminderAnchor?: string | null;
  reminderRepeatUntilJalali?: string | null;
  /**
   * «شرح اقدام» — what was actually done, written when the task is ticked off.
   *
   * Deliberately **not** in `taskToWriteInput`: that adapter posts a whole
   * record, and this is written by one gesture. The server refuses it for a
   * `SALES_FOLLOW_UP`, where `completeFollowUp` is the only writer.
   */
  completionNote?: string | null;
  /** Written on the same tick as the note, and also not in `taskToWriteInput`. */
  contactResult?: string | null;
  /** The files of «شرح اقدام», written on the tick with the note. */
  completionAttachments?: ActivityAttachment[];
  /** Files handed over with a new task. */
  attachments?: ActivityAttachment[];
  /** The feed message a task was raised from; settled at creation. */
  sourceActivityId?: string | null;
  customValues?: unknown;
}

export interface TaskWorkLog {
  id: string;
  taskId: string;
  kind: string;
  text: string | null;
  nextActionText?: string | null;
  nextActionDateJalali?: string | null;
  attachments: ActivityAttachment[];
  authorUserId: string;
  authorName: string;
  createdAt: string;
}

export const tasksApi = {
  correctCompletionNote: (id: string, completionNote: string, previousNote: string | null) =>
    api.put<{ completionNote: string | null }>(`/api/tasks/${id}/completion-note`, { completionNote, previousNote }),
  correctContactResult: (id: string, contactResult: string | null, previousResult: string | null) =>
    api.put<{ contactResult: string | null }>(`/api/tasks/${id}/contact-result`, { contactResult, previousResult }),
  workLogs: (id: string, page = 1, signal?: AbortSignal) =>
    api.get<{ rows: TaskWorkLog[]; hasMore: boolean }>(`/api/tasks/${id}/work-logs`, { page }, signal),
  addWorkLog: (id: string, text: string, attachments: ActivityAttachment[], nextAction?: { text: string; date: string }) =>
    api.post<{ row: TaskWorkLog }>(`/api/tasks/${id}/work-logs`, { text, attachments, nextAction }).then((r) => r.row),
  list: (query: Record<string, string | number | boolean | undefined>, signal?: AbortSignal) =>
    api.get<ListResponse<TaskRow>>("/api/tasks", query, signal),

  get: (id: string) => api.get<{ task: TaskRow }>(`/api/tasks/${id}`).then((r) => r.task),

  /** Open, overdue and due-today counts, aggregated in SQL. */
  summary: () => api.get<{ summary: TaskSummary }>("/api/tasks/summary").then((r) => r.summary),
  bulkCustomerCalls: (body: {
    customerIds: string[]; kind: string; description?: string | null;
    assignedToUserId?: string | null; startDate: string; perDay?: number | null; priority?: string | null;
  }) => api.post<BulkCallResult & { success: boolean }>("/api/tasks/bulk-customer-calls", body),
  contactResults: (query: { from?: string; to?: string; assigneeUserId?: string; result?: string }, signal?: AbortSignal) =>
    api.get<ContactResultReport>("/api/tasks/contact-results", query, signal),

  /**
   * Moves several cards into one column.
   *
   * Tasks and referrals travel in the same call because the board does not
   * distinguish them — a person drags a card, not a record type — and one
   * request keeps a column from rearranging itself an item at a time.
   *
   * `refused` is reported rather than swallowed: a card that would not move is
   * one the person can see sitting where they left it, and silence there reads
   * as the board being broken.
   */
  moveToLane: (lane: MovableLane, ids: { taskIds?: string[]; referralIds?: string[] }) =>
    api.post<{
      moved: number;
      refused: number;
      /**
       * One sentence per rule that refused something.
       *
       * Three cards can be refused for three different reasons — a follow-up
       * dragged into «انجام شده», a chase pushed into «برای انجام», an
       * assignee already at their limit — and the single hardcoded message
       * this screen used to show could only ever describe the first.
       */
      reasons: string[];
      topUp: WorkLoad;
    }>("/api/tasks/board/move", { lane, ...ids }),

  /**
   * Fills «در حال انجام» back up to this person's minimum.
   *
   * A POST because it writes. The board asks for it when it opens and after
   * anything is finished — the two moments the floor can have been crossed —
   * rather than the server doing it as a side effect of a read.
   */
  topUp: () =>
    api.post<{ topUp: WorkLoad }>("/api/tasks/board/top-up", {}).then((r) => r.topUp),

  create: (input: TaskWriteInput) =>
    api.post<{ task: TaskRow }>("/api/tasks", input).then((r) => r.task),

  update: (id: string, input: TaskWriteInput) =>
    api.put<{ task: TaskRow }>(`/api/tasks/${id}`, input).then((r) => r.task),

  remove: (id: string) => api.delete<Record<string, never>>(`/api/tasks/${id}`),
  /**
   * «دیدم» — one occurrence answered, so it does not come back today and the
   * next one in the series still does. Named rather than flagged, and not in the
   * route's writable list, so only this call can write it.
   */
  ackReminder: (id: string, occurrence: string) =>
    api.post<{ success: boolean }>(`/api/tasks/${id}/reminder-ack`, { occurrence }),
  /**
   * «ارسال به همکار» — after the tick has landed, hand the work on as a task,
   * a referral or a notice (`src/utils/taskHandoff.ts`).
   */
  handoff: (id: string, body: HandoffBody) =>
    api.post<{
      success: boolean; mode: HandoffMode; taskId: string | null;
      activityId: string | null; categoryName: string | null;
    }>(`/api/tasks/${id}/handoff`, body),
};

/**
 * The handoff half of a tick, after the completion has landed.
 *
 * Two requests, never one: the completion is true on its own, so a handoff the
 * server refuses leaves the task finished and answers with the sentence to show
 * — rather than throwing and making the tick read as having failed.
 */
export async function sendHandoff(taskId: string, handoff: HandoffBody | null | undefined): Promise<string | null> {
  if (!handoff) return null;
  try {
    await tasksApi.handoff(taskId, handoff);
    return null;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return `کار ثبت شد، ولی ارسال به همکار انجام نشد:\n${reason}`;
  }
}

/** What the completion modal sends for «ارسال به همکار». */
export interface HandoffBody {
  mode: HandoffMode;
  recipientUserId: string;
  text: string;
  attachments: ActivityAttachment[];
  dueDate?: string | null;
  priority?: string | null;
  categoryId?: string | null;
  /** «برای خودم» only: the next action's kind, used as its title. */
  kind?: string | null;
}

/* ------------------------------- adapter ------------------------------- */

function parseTaskJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    return (JSON.parse(raw) ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** A row, in the shape the existing markup expects. */
export function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? "",
    relatedToType: (row.relatedToType ?? undefined) as Task["relatedToType"],
    relatedToId: row.relatedToId ?? undefined,
    relatedToName: row.relatedToName ?? undefined,
    createdByUserId: row.createdByUserId ?? null,
    createdByName: row.createdByName ?? undefined,
    // The board's own three: when work started, when it closed, and what kind
    // of work it is — the last of which decides what pressing the card does.
    startedAt: row.startedAtJalali ?? undefined,
    completedAt: row.completedAtJalali ?? undefined,
    taskKind: row.taskKind ?? undefined,
    /*
      What came of the chase, printed on the card.

      A follow-up's two halves are on two different rows — the note belongs to
      the call that ended, the description to the one being asked for — and the
      card had neither, so a completed follow-up said only «انجام شده».
    */
    followUpResult: row.followUpResult ?? undefined,
    completionNote: row.completionNote ?? undefined,
    contactResult: row.contactResult ?? undefined,
    attachments: parseAttachmentList(row.attachments),
    completionAttachments: parseAttachmentList(row.completionAttachments),
    previousTaskId: row.previousTaskId ?? undefined,
    previousTaskTitle: row.previousTaskTitle ?? undefined,
    createdAt: row.createdAt,
    relatedProject: row.relatedProject ?? undefined,
    priority: row.priority as Task["priority"],
    status: row.status as Task["status"],
    dueDate: row.dueDateJalali ?? "",
    dueDateByAssignee: !!row.dueDateByAssignee,
    assignedTo: row.assignedToName ?? "",
    // Carried so a save from the board or the calendar writes the assignee
    // back as it found them. Without it every edit sent a null id and detached
    // the task from its owner, leaving only the name behind.
    assignedToUserId: row.assignedToUserId ?? undefined,
    reminderEnabled: row.reminderEnabled,
    reminderDate: row.reminderDateJalali ?? undefined,
    reminderTime: row.reminderTime ?? undefined,
    reminderRepeat: row.reminderRepeat ?? undefined,
    reminderAnchor: row.reminderAnchor ?? undefined,
    reminderRepeatUntilJalali: row.reminderRepeatUntilJalali ?? undefined,
    reminderAckedFor: row.reminderAckedFor ?? undefined,
    // The card draws a custom-fields block from these. Tasks have no detail
    // endpoint at all — the row *is* the record here, so a field the adapter
    // drops is gone for good.
    customValues: parseTaskJson(row.customValues),
  } as Task;
}

/**
 * A form's state, as the write endpoint wants it.
 *
 * The assignee is carried as both an id and a name: the id is what the server
 * scopes visibility by, the name is what stays readable if the account is later
 * removed.
 */
export function taskToWriteInput(
  task: Partial<Task> & { assignedToUserId?: string | null },
): TaskWriteInput {
  return {
    title: task.title,
    description: task.description ?? null,
    relatedToType: task.relatedToType ?? null,
    relatedToId: task.relatedToId ?? null,
    relatedToName: task.relatedToName ?? null,
    priority: task.priority,
    status: task.status,
    dueDate: task.dueDate ?? null,
    dueDateByAssignee: !!task.dueDateByAssignee,
    assignedToUserId: task.assignedToUserId ?? null,
    assignedToName: task.assignedTo ?? null,
    reminderEnabled: task.reminderEnabled,
    reminderDate: task.reminderDate ?? null,
    reminderTime: task.reminderTime ?? null,
    reminderRepeat: task.reminderRepeat ?? null,
    reminderAnchor: task.reminderAnchor ?? null,
    reminderRepeatUntilJalali: task.reminderRepeatUntilJalali ?? null,
  };
}
