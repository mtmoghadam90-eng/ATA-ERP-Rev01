import { Prisma } from "@prisma/client";
import { getDb } from "../db";
import { AuthUser, hasPermission } from "../auth";
import { ListQuery, ListResult, buildResult, paginationArgs, searchClause } from "../listing";
import { expandDateFields, jalaliToDate } from "../dates";
import { addDaysToShamsi, getTodayShamsi, jalaliToGregorian } from "../../dateUtils";
import { toNullableString } from "../childSync";
import {
  ITEM_CANCELLED, ITEM_LOST, ITEM_WON, getProformaOutcome, notTechnical, outcomeWhere,
  type ProformaOutcome,
} from "../proformaStatus";
import { syncProjectStatus } from "./proformaService";
import { scheduleCustomerValueRecalculation } from "./customerValueRecalc";
import { afterCommit } from "../afterCommit";
import { processWorkflowRules } from "./workflowService";
import { logAction } from "./auditService";
import { ACTIVITY_CATEGORY, logProjectFact } from "./projectActivityLog";
import {
  AUTO_CLOSE_NOTE, CHASEABLE_OUTCOMES, FINISHED_TASK_STATUSES, FollowUpCompletionInput,
  FollowUpCorrectionInput, FollowUpHealth, completionRefusalReason, correctionRefusalReason,
  followUpActivityText, followUpHealthOf, healthRank, isTerminalOutcome,
  normalizeFollowUpState, recordedDecision, stateAfterDecision,
  noResponseSettlement, withNoResponseSettlement,
  type SettleOutcome,
} from "../../utils/salesFollowUp";
import { TASK_CANCELLED, TASK_TODO } from "../../utils/workBoard";
import {
  FOLLOW_UP_KIND, impliesTechnicalApproval, technicalApprovalRefusal,
  technicalDocumentStatus, technicalSettlementRefusal, type TechnicalDocumentStatus,
} from "../../utils/salesFollowUp";
import { PROFORMA_SENT_STATUS, PROFORMA_TECHNICAL_TYPE } from "../../utils/moduleStatuses";
import { relationSpellings, taskRelationKind } from "../../utils/taskRelations";
import { visibilityClause } from "./taskService";
import { resolveAssignee } from "./assigneeLookup";

/**
 * Chasing quotations: the server half.
 *
 * ## Why the completion is one transaction and not three requests
 *
 * Finishing a follow-up means, in the same breath: closing the task in hand,
 * recording what the customer said, moving the proforma's follow-up state, and
 * — when the person chose "next action" — raising the task that replaces it.
 * Done as separate calls from the browser, any failure after the first leaves
 * the state this whole feature exists to prevent: a quotation marked as being
 * actively followed up, with the follow-up task completed and nothing to
 * replace it. Nobody is chasing it and nothing says so.
 *
 * So it is one operation, and the write of the next task sits inside the same
 * transaction as the completion of the old one.
 *
 * ## What this service does not do
 *
 * It does not create the *first* follow-up task. That is the workflow engine's
 * job, driven by a rule the user can edit, and putting it here would make the
 * timing, the assignee and the priority uneditable code. The only tasks this
 * file creates are the continuations of a follow-up somebody is completing, and
 * the one raised when a closed follow-up is deliberately reopened.
 */

const OPEN_TASK: Prisma.TaskWhereInput = { status: { notIn: [...FINISHED_TASK_STATUSES] } };

/**
 * The quotations a follow-up queue is about, as a query.
 *
 * A document whose result is known needs no next action — that is what settled
 * means — so a won, lost or cancelled one has no business here, and asking
 * somebody to plan a next step for one is nonsense. A draft is excluded for the
 * opposite reason: it has not been sent to anybody yet.
 *
 * The catch is that the outcome is **derived** from the line statuses and
 * `isCancelled`, not stored — a fully-won proforma still has `isCancelled:
 * false` and a stored status of «ارسال شده», so filtering on columns lets every
 * won and lost quotation straight through. This is the same problem the grid's
 * status filter has, and it gets the same answer: `outcomeWhere` turns each
 * outcome into the query that finds it, and the queue is the union of the ones
 * worth chasing. `test:rules` holds this clause against `getProformaOutcome`
 * over every combination of lines rather than against a second reading of the
 * rule.
 *
 * Filtering by outcome rather than by "the sweep has run" is also what makes
 * the screen right for documents written before any of this existed: their
 * follow-ups were never closed because there were none, and they must still not
 * appear.
 */
export function chaseableWhere(): Prisma.ProformaWhereInput {
  return {
    OR: CHASEABLE_OUTCOMES.map((outcome) => outcomeWhere(outcome)).filter(
      (w): w is Record<string, unknown> => w !== null,
    ) as Prisma.ProformaWhereInput[],
  };
}

/**
 * A technical proposal still waiting on the customer.
 *
 * It is chased like a quotation — somebody rings to ask whether the
 * specification is accepted — but its destination is the technical approval
 * rather than a win, so «still open» is not read off its lines (which describe
 * no sale) but off the document: sent, not cancelled, not yet approved.
 */
export function pendingTechnicalWhere(): Prisma.ProformaWhereInput {
  return {
    proformaType: PROFORMA_TECHNICAL_TYPE,
    status: PROFORMA_SENT_STATUS,
    isCancelled: false,
    technicalApprovedDate: null,
  };
}

/**
 * Every document the sales desk chases, each toward its own destination: a
 * priced quotation until it is decided, a technical proposal until it is
 * approved. One project routinely holds both.
 */
export function followUpQueueWhere(): Prisma.ProformaWhereInput {
  return { OR: [{ AND: [chaseableWhere(), notTechnical()] }, pendingTechnicalWhere()] };
}

/** The proforma's derived outcome, which decides whether the sale is over. */
async function outcomeOf(
  tx: Prisma.TransactionClient,
  proformaId: string,
): Promise<ProformaOutcome> {
  const pf = await tx.proforma.findUnique({
    where: { id: proformaId },
    select: { status: true, isCancelled: true, items: { select: { status: true } } },
  });
  return getProformaOutcome((pf ?? { status: "", items: [] }) as never);
}

/**
 * Closes the unfinished sales follow-ups on one proforma.
 *
 * Used from two places that mean the same thing — the sale reached a terminal
 * outcome, or the document was superseded by a revision and cancelled — and
 * from neither of them does anybody want a task left on their list for a
 * quotation that is over.
 *
 * Scoped to `taskKind: SALES_FOLLOW_UP` on purpose: a person may well have
 * attached an ordinary task to the same proforma ("send the customer the
 * calibration certificates"), and that work does not stop being necessary
 * because the quotation was won.
 */
export async function closeFollowUpTasks(
  tx: Prisma.TransactionClient,
  proformaId: string,
  todayJalali: string,
  note: string = AUTO_CLOSE_NOTE,
): Promise<number> {
  const result = await tx.task.updateMany({
    where: {
      taskKind: "SALES_FOLLOW_UP",
      relatedToType: "proforma",
      relatedToId: proformaId,
      ...OPEN_TASK,
    },
    data: {
      status: "انجام شده",
      completionNote: note,
      ...expandDateFields({ completedAt: todayJalali }, ["completedAt"]),
    },
  });
  return result.count;
}

/* --------------------------- completing a follow-up ------------------------ */

export type CompleteOutcome =
  | {
      ok: true;
      taskId: string;
      nextTaskId: string | null;
      followUpState: string;
      /**
       * The commercial outcome this completion wrote, if any, plus the job it
       * belongs to — so the screen can ask the one question the proforma's own
       * outcome modal asks after a settlement: is the project's «پیش‌فاکتور»
       * activity category finished with?
       */
      settledOutcome: SettleOutcome | null;
      projectId: string | null;
      proformaNumber: string;
    }
  | { ok: false; reason: string; code?: "not-found" | "forbidden" | "invalid" };

/**
 * Brings `Proforma.technicalApprovedDate` into line with the recorded chases.
 *
 * The approval is a fact about the document and the chases are the evidence
 * for it, so this re-derives rather than toggles: approved while **any**
 * recorded result on the document says «تأیید پیشنهاد فنی», whichever chase it
 * was. A second approval keeps the first date — the customer approved it then,
 * and the day it was said again is not news — and a correction that removes the
 * last such result clears it. Folded through `impliesTechnicalApproval`, which
 * SQL cannot ask, so the handful of results on one document are read.
 *
 * Answers whether the stamp moved, so the caller re-derives the project only
 * when there is something to re-derive.
 */
async function syncTechnicalApproval(
  tx: Prisma.TransactionClient,
  proformaId: string,
  todayJalali: string,
): Promise<boolean> {
  const [proforma, results] = await Promise.all([
    tx.proforma.findUnique({
      where: { id: proformaId },
      select: { technicalApprovedDate: true },
    }),
    tx.task.findMany({
      where: {
        taskKind: FOLLOW_UP_KIND, relatedToType: "proforma", relatedToId: proformaId,
        followUpResult: { not: null },
      },
      select: { followUpResult: true },
    }),
  ]);
  if (!proforma) return false;

  const approved = results.some((r) => impliesTechnicalApproval(r.followUpResult));
  const stamped = !!proforma.technicalApprovedDate;
  if (approved === stamped) return false;

  await tx.proforma.update({
    where: { id: proformaId },
    data: approved
      ? expandDateFields({ technicalApprovedDate: todayJalali }, ["technicalApprovedDate"])
      : { technicalApprovedDate: null, technicalApprovedDateJalali: null },
  });
  return true;
}

/**
 * Re-derives a technical approval after a follow-up task has gone.
 *
 * The approval is a stamp derived from the recorded chases, and a chase can be
 * deleted through the ordinary task delete — which knew nothing of it, so the
 * stamp outlived its evidence and every later recalculation went on reporting
 * the project as technically approved. Called inside the delete's own
 * transaction, only for a follow-up whose result named an approval.
 */
export async function resyncApprovalAfterFollowUpRemoved(
  tx: Prisma.TransactionClient,
  task: { taskKind?: string | null; relatedToType?: string | null; relatedToId?: string | null; followUpResult?: string | null },
  todayJalali: string,
  user: AuthUser,
): Promise<void> {
  if (task.taskKind !== FOLLOW_UP_KIND || task.relatedToType !== "proforma" || !task.relatedToId) return;
  if (!impliesTechnicalApproval(task.followUpResult)) return;
  if (!(await syncTechnicalApproval(tx, task.relatedToId, todayJalali))) return;
  const proforma = await tx.proforma.findUnique({
    where: { id: task.relatedToId }, select: { projectId: true },
  });
  if (proforma?.projectId) await syncProjectStatus(tx, proforma.projectId, todayJalali, user);
}

/**
 * Records the result of one follow-up and decides what happens next.
 *
 * The assignee of the *next* task defaults to the project's sales expert, not
 * to whoever pressed the button: a support engineer may complete a follow-up on
 * behalf of the desk, and the chase still belongs to the person selling the job.
 */
export async function completeFollowUp(
  taskId: string,
  rawInput: FollowUpCompletionInput,
  user: AuthUser,
  todayJalali: string,
): Promise<CompleteOutcome> {
  const db = getDb();

  const task = await db.task.findUnique({ where: { id: taskId } });
  if (!task) return { ok: false, reason: "وظیفه یافت نشد.", code: "not-found" };

  // The assignee may always finish their own follow-up; anyone else needs the
  // module. Same rule the task module already applies to editing.
  if (!hasPermission(user, "tasks") && task.assignedToUserId !== user.id) {
    return { ok: false, reason: "شما اجازه دسترسی به این بخش را ندارید.", code: "forbidden" };
  }
  if (task.taskKind !== "SALES_FOLLOW_UP" || task.relatedToType !== "proforma" || !task.relatedToId) {
    return { ok: false, reason: "این وظیفه یک پیگیری فروش مرتبط با پیش‌فاکتور نیست.", code: "invalid" };
  }
  if ((FINISHED_TASK_STATUSES as readonly string[]).includes(task.status)) {
    return { ok: false, reason: "این پیگیری قبلاً بسته شده است.", code: "invalid" };
  }

  const proformaId = task.relatedToId;
  const outcome = await outcomeOf(db as unknown as Prisma.TransactionClient, proformaId);

  const proforma = await db.proforma.findUnique({
    where: { id: proformaId },
    select: {
      id: true, proformaNumber: true, projectId: true, proformaType: true,
      project: { select: { salesExpert: true } },
    },
  });
  if (!proforma) return { ok: false, reason: "پیش‌فاکتور یافت نشد.", code: "not-found" };

  /*
   * «عدم پاسخ» closes the sale it was about, so it carries its settlement —
   * filled in here as well as on the form, since a caller sending the decision
   * alone must not leave the quotation undecided with nothing chasing it.
   */
  const input = withNoResponseSettlement(
    rawInput, proforma.proformaType, isTerminalOutcome(outcome),
  );

  // The same rule the modal runs, re-run here: the form must not be able to
  // submit what the server would refuse, and the server must not trust that it
  // did not.
  const refusal = completionRefusalReason(input, {
    todayJalali,
    outcomeIsTerminal: isTerminalOutcome(outcome),
  });
  if (refusal) return { ok: false, reason: refusal, code: "invalid" };
  const approvalRefusal = technicalApprovalRefusal(input.followUpResult, proforma.proformaType)
    ?? technicalSettlementRefusal(input.settleOutcome, proforma.proformaType);
  if (approvalRefusal) return { ok: false, reason: approvalRefusal, code: "invalid" };

  const decision = input.decision;
  const settleOutcome = input.settleOutcome ?? null;
  const nextState = stateAfterDecision(decision);
  const followUpResult = toNullableString(input.followUpResult, 200);
  const completionNote = toNullableString(input.completionNote);

  const result = await db.$transaction(async (tx) => {
    /*
     * A conditional close, so a double-clicked button completes once.
     *
     * `updateMany` with the open-status condition is the same claim the
     * assistant's proposals use: the second attempt matches no rows and the
     * transaction below it never runs, rather than completing the task twice
     * and raising two "next actions".
     */
    const claimed = await tx.task.updateMany({
      where: { id: taskId, ...OPEN_TASK },
      data: {
        status: "انجام شده",
        followUpResult,
        completionNote,
        ...expandDateFields({ completedAt: todayJalali }, ["completedAt"]),
      },
    });
    if (claimed.count === 0) return null;

    let nextTaskId: string | null = null;

    if (decision === "NEXT_ACTION" || decision === "DEFER") {
      /*
       * The replacement, written inside the same transaction as the close.
       *
       * This is the invariant the whole operation exists for: it must be
       * impossible to end up with the old task completed, the proforma still
       * OPEN, and nothing to chase it with.
       */
      const dueDate = decision === "DEFER" ? input.deferredUntil! : input.nextDueDate!;
      const title = decision === "DEFER"
        ? `پیگیری مجدد پیش‌فاکتور ${proforma.proformaNumber}`
        : String(input.nextTitle);

      // The sales engineer of the job, not the person completing this.
      const assigneeName = toNullableString(input.nextAssignedToName, 200)
        ?? proforma.project?.salesExpert
        ?? task.assignedToName;
      /*
       * Matched on the folded name, and falling back to whoever has this task.
       *
       * An exact comparison is not the same question — see `assigneeName.ts` —
       * and a miss used to leave the next follow-up with a name and no id: it
       * read as assigned on the card and belonged to nobody.
       */
      const assignee = await resolveAssignee(assigneeName, task.assignedToUserId, tx);

      /*
       * The next chase's own words, not the last call's.
       *
       * `completionNote` is what happened on the call that just ended, and it
       * used to be copied onto the replacement — so the card telling somebody
       * what to do next described what somebody else had already done. The
       * field wins where it was sent; a caller that omits it entirely (n8n
       * drives this endpoint too) keeps the carry-forward, and DEFER has no
       * box to type one into, so it keeps it as the only context it has.
       */
      const nextDescription = input.nextDescription != null
        ? String(input.nextDescription)
        : completionNote ?? "";

      const next = await tx.task.create({
        data: {
          title,
          description: nextDescription,
          taskKind: "SALES_FOLLOW_UP",
          relatedToType: "proforma",
          relatedToId: proformaId,
          relatedToName: proforma.proformaNumber,
          /*
           * The urgency chosen on the form, inheriting this chase's only when
           * nobody said. A follow-up raised because the customer went quiet and
           * one raised to close a deal this week are not equally urgent, and
           * before this the second inherited the first.
           */
          priority: toNullableString(input.nextPriority, 20) ?? task.priority,
          status: TASK_TODO,
          ...expandDateFields({ dueDate }, ["dueDate"]),
          assignedToUserId: assignee.assignedToUserId,
          assignedToName: assignee.assignedToName || task.assignedToName,
        } as Prisma.TaskUncheckedCreateInput,
      });
      nextTaskId = next.id;
    }

    await tx.proforma.update({
      where: { id: proformaId },
      data: {
        followUpState: nextState,
        // Cleared unless this decision *is* the deferral: a quotation that is
        // being actively chased again must not keep a date saying it is parked.
        ...(decision === "DEFER"
          ? expandDateFields({ deferredUntil: input.deferredUntil }, ["deferredUntil"])
          : { deferredUntil: null, deferredUntilJalali: null }),
        // Cancelling is the ERP's own flag, not a line status: it is a fact
        // about the document, and the outcome rule reads it first.
        ...(settleOutcome === "CANCELLED" ? { isCancelled: true } : {}),
      },
    });

    /*
     * The commercial outcome, written in the same transaction as the result
     * that justified it.
     *
     * A person answered «yes, also update the proforma» on a call that ended
     * the sale, so the two must land together: the alternative is a follow-up
     * recorded as «تأیید نهایی خرید» against a document still sitting in the
     * queue as open, which is precisely the state this screen exists to stop.
     *
     * Every line is set, because this is the whole-document answer. A part-won
     * document is decided line by line in the proforma's own outcome modal —
     * `SETTLE_OUTCOMES` deliberately does not offer «نیمه برنده».
     */
    /*
     * «تأیید پیشنهاد فنی» — recorded onto the document, in the same transaction
     * as the result that says so. Not a settlement: no line moves, so nothing
     * about the sale is decided; the project's status and stage are derived
     * from the stamp below.
     */
    const approvalMoved = impliesTechnicalApproval(followUpResult)
      && await syncTechnicalApproval(tx, proformaId, todayJalali);

    if (settleOutcome) {
      await tx.proformaItem.updateMany({
        where: { proformaId },
        data: {
          status: settleOutcome === "WON" ? ITEM_WON
            : settleOutcome === "LOST" ? ITEM_LOST
              : ITEM_CANCELLED,
          // Only a loss carries one, and only onto the lines being marked lost.
          lossReason: settleOutcome === "LOST"
            ? toNullableString(input.settleLossReason, 300)
            : null,
        },
      });

    }

    // The same function the outcome modal calls, so the two cannot disagree
    // about what this project's status becomes — once, for either reason.
    if (settleOutcome || approvalMoved) {
      await syncProjectStatus(tx, proforma.projectId, todayJalali, user);
    }

    return { nextTaskId };
  });

  if (!result) {
    return { ok: false, reason: "این پیگیری هم‌زمان توسط کاربر دیگری بسته شد.", code: "invalid" };
  }

  const nextDueJalali = decision === "NEXT_ACTION" ? input.nextDueDate ?? null : null;

  /*
   * Marking a quotation won or lost is exactly what turns it into a sale, so
   * the gross profit behind every customer's rank has moved. Coalesced and
   * unable to fail the write, like every other caller.
   */
  if (settleOutcome) scheduleCustomerValueRecalculation();

  /*
   * The chase is closed — a «پایان کار» the engine could not hear.
   *
   * Deliberately not the same event as the outcome moving: «تأیید نهایی خرید»
   * settles the sale and already fires `proforma_outcome_change` through
   * `syncProjectStatus` above, while a deferral, a silence and an ordinary next
   * action settle nothing and fired **nothing at all** — so a rule like «اگر
   * پیگیری با نتیجهٔ فلان بسته شد، به مدیر فروش اطلاع بده» had no event to hang
   * on. `settledOutcome` travels with it so a rule can ask for either half.
   */
  await afterCommit("follow_up_completed", () => processWorkflowRules(
    "follow_up_completed",
    {
      taskId,
      proformaId: proforma.id,
      proformaNumber: proforma.proformaNumber,
      projectId: proforma.projectId,
      followUpResult: followUpResult ?? null,
      decision,
      settledOutcome: settleOutcome ?? null,
      nextTaskId: result.nextTaskId ?? null,
    },
    user,
  ));

  // The timeline and the audit entry are after-commit work: neither may fail a
  // completion that has already happened.
  await afterCommit("sales follow-up completion", async () => {
    await logAction(
      {
        action: "UPDATE",
        module: "وظایف",
        entityId: taskId,
        description: `ثبت نتیجه پیگیری پیش‌فاکتور ${proforma.proformaNumber}: ${followUpResult ?? "-"}`,
        beforeState: task,
      },
      user,
      todayJalali,
    );

    await logProjectFact(
      {
        projectId: proforma.projectId,
        categoryName: ACTIVITY_CATEGORY.PROFORMAS,
        sourceType: "PROFORMA",
        sourceId: proforma.id,
        text: followUpActivityText({
          proformaNumber: proforma.proformaNumber,
          followUpResult,
          completionNote,
          nextTitle: decision === "NEXT_ACTION" ? input.nextTitle : null,
          nextDueDateJalali: nextDueJalali,
          deferredUntilJalali: decision === "DEFER" ? input.deferredUntil ?? null : null,
          decision,
        }),
      },
      user,
      todayJalali,
    );
  });

  return {
    ok: true,
    taskId,
    nextTaskId: result.nextTaskId,
    followUpState: nextState,
    /*
     * What was written onto the quotation, and the job it belongs to.
     *
     * Settling a sale from here is the same event as settling it in the
     * proforma's own outcome modal, and that one asks whether the project's
     * «پیش‌فاکتور» activity category is finished with. The screen needs both
     * facts to ask the same question; deriving them in the browser would mean
     * a second reading of `impliedSettlement` *and* of whether the person
     * actually answered yes, which is exactly how two screens come to disagree.
     */
    settledOutcome: settleOutcome ?? null,
    projectId: proforma.projectId ?? null,
    proformaNumber: proforma.proformaNumber,
  };
}

/* ------------------------------- reactivation ------------------------------ */

export interface ReactivateInput {
  title?: string | null;
  dueDate?: string | null;
  assignedToName?: string | null;
  /**
   * «شرح اقدام» and «اولویت» — what this chase is for, and how urgent it is.
   *
   * Both absent keep what this endpoint has always done: no description, and
   * «متوسط». They exist because the tasks screen now raises a follow-up here
   * rather than through `POST /api/tasks`, and a person filling in a form has
   * both boxes in front of them — a chase raised because a deal closes this
   * week and one raised because the customer went quiet are not equally
   * urgent, and the queue orders on exactly that.
   */
  description?: string | null;
  priority?: string | null;
}

/* ------------------ closing the quotations «عدم پاسخ» stranded ----------------- */

export interface StrandedCloseOutcome {
  /**
   * What was settled, with the job it belongs to — so the screen can ask the
   * question every other settlement asks: is the project's «پیش‌فاکتور»
   * activity category finished with?
   */
  closed: {
    id: string;
    proformaNumber: string;
    projectId: string | null;
    settledOutcome: SettleOutcome;
  }[];
  /** Ids that were not closed, each with the sentence saying why. */
  skipped: { id: string; reason: string }[];
}

/**
 * Settles the quotations the old «عدم پاسخ» left undecided.
 *
 * Before «عدم پاسخ» closed the sale, choosing it moved `followUpState` alone:
 * the lines stayed «جاری», the project stayed «ارائه پیش‌فاکتور», and nothing
 * chased the document. This gives each of those the answer the decision gives
 * now — `noResponseSettlement`, the same rule — one transaction per document so
 * a refusal on one does not undo the rest. A person presses the button; nothing
 * here runs on its own.
 *
 * Only a document that is really stranded is touched: still NO_RESPONSE, and
 * with no decided outcome. One reactivated or settled since the list was drawn
 * is skipped and reported.
 */
export async function closeStrandedNoResponse(
  proformaIds: string[],
  user: AuthUser,
  todayJalali: string,
): Promise<StrandedCloseOutcome | null> {
  if (!hasPermission(user, "proformas")) return null;
  const db = getDb();
  const ids = [...new Set(proformaIds.filter((id) => typeof id === "string" && id))].slice(0, 200);
  const out: StrandedCloseOutcome = { closed: [], skipped: [] };

  for (const id of ids) {
    const proforma = await db.proforma.findUnique({
      where: { id },
      select: {
        id: true, proformaNumber: true, projectId: true, proformaType: true,
        followUpState: true, status: true, isCancelled: true,
        items: { select: { status: true } },
      },
    });
    if (!proforma) {
      out.skipped.push({ id, reason: "پیش‌فاکتور یافت نشد." });
      continue;
    }
    if (normalizeFollowUpState(proforma.followUpState) !== "NO_RESPONSE"
      || isTerminalOutcome(getProformaOutcome(proforma as never))) {
      out.skipped.push({ id, reason: `${proforma.proformaNumber} دیگر در وضعیت «بدون پاسخ» باز نیست.` });
      continue;
    }

    const closing = noResponseSettlement(proforma.proformaType);
    await db.$transaction(async (tx) => {
      await tx.proformaItem.updateMany({
        where: { proformaId: id },
        data: {
          status: closing.settleOutcome === "LOST" ? ITEM_LOST : ITEM_CANCELLED,
          lossReason: closing.settleLossReason,
        },
      });
      await tx.proforma.update({
        where: { id },
        data: closing.settleOutcome === "CANCELLED" ? { isCancelled: true } : {},
      });
      await closeFollowUpTasks(tx, id, todayJalali);
      await syncProjectStatus(tx, proforma.projectId, todayJalali, user);
    });
    out.closed.push({
      id,
      proformaNumber: proforma.proformaNumber,
      projectId: proforma.projectId ?? null,
      settledOutcome: closing.settleOutcome,
    });

    await afterCommit("stranded no-response close", () => logProjectFact(
      {
        projectId: proforma.projectId,
        categoryName: ACTIVITY_CATEGORY.PROFORMAS,
        sourceType: "PROFORMA",
        sourceId: proforma.id,
        text: closing.settleOutcome === "LOST"
          ? `پیش‌فاکتور ${proforma.proformaNumber} به دلیل عدم پاسخ مشتری توسط {actor} «باخته» ثبت شد.`
          : `پیشنهاد فنی ${proforma.proformaNumber} به دلیل عدم پاسخ مشتری توسط {actor} لغو شد.`,
      },
      user,
      todayJalali,
    ));
  }

  if (out.closed.length) scheduleCustomerValueRecalculation();
  return out;
}

/**
 * Puts an abandoned quotation back on somebody's list.
 *
 * Deliberately requires a task. Flipping the state back to OPEN on its own
 * would produce exactly the situation the health check counts as a fault —
 * actively followed up, with nothing planned — so reactivation *is* the
 * creation of the next follow-up, and the state follows from it.
 */
export async function reactivateFollowUp(
  proformaId: string,
  input: ReactivateInput,
  user: AuthUser,
  todayJalali: string,
): Promise<CompleteOutcome> {
  if (!hasPermission(user, "proformas")) {
    return { ok: false, reason: "شما اجازه دسترسی به این بخش را ندارید.", code: "forbidden" };
  }

  const db = getDb();
  const proforma = await db.proforma.findUnique({
    where: { id: proformaId },
    select: {
      id: true, proformaNumber: true, projectId: true,
      // Both halves of the outcome rule: a settled quotation gets no next action.
      status: true, isCancelled: true, items: { select: { status: true } },
      project: { select: { salesExpert: true } },
    },
  });
  if (!proforma) return { ok: false, reason: "پیش‌فاکتور یافت نشد.", code: "not-found" };

  /*
   * A quotation whose result is known needs nobody chasing it.
   *
   * The screen does not offer the button for these — they are filtered out of
   * the queue entirely — but the endpoint is the authority: a page left open
   * while somebody else marked the document won must not be able to raise a
   * follow-up on a finished sale.
   */
  if (isTerminalOutcome(getProformaOutcome(proforma as never))) {
    return {
      ok: false,
      code: "invalid",
      reason: "تکلیف این پیش‌فاکتور مشخص شده است و نیازی به اقدام بعدی ندارد.",
    };
  }

  const dueDate = toNullableString(input.dueDate, 10);
  if (!dueDate) return { ok: false, reason: "تاریخ اقدام بعدی الزامی است.", code: "invalid" };

  const title = toNullableString(input.title, 400)
    ?? `پیگیری مجدد پیش‌فاکتور ${proforma.proformaNumber}`;
  const assigneeName = toNullableString(input.assignedToName, 200)
    ?? proforma.project?.salesExpert
    ?? null;

  const created = await db.$transaction(async (tx) => {
    // Nothing to reactivate if somebody already did: the queue would then show
    // two open follow-ups on one quotation.
    const open = await tx.task.findFirst({
      where: {
        taskKind: "SALES_FOLLOW_UP", relatedToType: "proforma",
        relatedToId: proformaId, ...OPEN_TASK,
      },
      select: { id: true },
    });
    if (open) return null;

    /*
     * The same fold, and a fallback this path did not have at all.
     *
     * This is where it was reported: a reactivated follow-up whose sales expert
     * did not match an account character for character was created with the
     * name on it and `assignedToUserId: null` — so it looked exactly like the
     * others, and was missing from «به من ارجاع شده» and from every board but
     * «همه وظایف». The person reactivating it takes it if nobody matches, which
     * is at worst one reassignment and never a task belonging to nobody.
     */
    const assignee = await resolveAssignee(assigneeName, user.id, tx);

    const task = await tx.task.create({
      data: {
        title,
        description: toNullableString(input.description),
        taskKind: "SALES_FOLLOW_UP",
        relatedToType: "proforma",
        relatedToId: proformaId,
        relatedToName: proforma.proformaNumber,
        priority: toNullableString(input.priority, 20) ?? "متوسط",
        status: TASK_TODO,
        ...expandDateFields({ dueDate }, ["dueDate"]),
        assignedToUserId: assignee.assignedToUserId,
        assignedToName: assignee.assignedToName,
      } as Prisma.TaskUncheckedCreateInput,
    });

    await tx.proforma.update({
      where: { id: proformaId },
      data: { followUpState: "OPEN", deferredUntil: null, deferredUntilJalali: null },
    });

    return task;
  });

  if (!created) {
    return { ok: false, reason: "برای این پیش‌فاکتور یک پیگیری باز وجود دارد.", code: "invalid" };
  }

  await afterCommit("sales follow-up reactivation", async () => {
    await logProjectFact(
      {
        projectId: proforma.projectId,
        categoryName: ACTIVITY_CATEGORY.PROFORMAS,
        sourceType: "PROFORMA",
        sourceId: proforma.id,
        text: `پیگیری پیش‌فاکتور ${proforma.proformaNumber} توسط {actor} دوباره فعال شد؛ اقدام بعدی: «${title}» تا ${dueDate}.`,
      },
      user,
      todayJalali,
    );
  });

  /*
   * Reactivation settles nothing — it puts a quotation back on somebody's list
   * — so there is no category to ask about here.
   */
  return {
    ok: true,
    taskId: created.id,
    nextTaskId: created.id,
    followUpState: "OPEN",
    settledOutcome: null,
    projectId: proforma.projectId ?? null,
    proformaNumber: proforma.proformaNumber,
  };
}

/* --------------------------------- the queue ------------------------------- */

/**
 * How much of the queue the ranking is computed over.
 *
 * The rank comes from the open follow-up task, so it cannot be an `orderBy` —
 * the whole matched set has to be read to order it. Bounded because "read
 * everything" is how a screen becomes slow silently, and flagged because a
 * silently dropped row is worse than a slow one.
 */
const QUEUE_SCAN_LIMIT = 500;

export const FOLLOW_UP_SORTABLE = ["sentDate", "issueDate", "finalAmount"] as const;
export const FOLLOW_UP_FILTERABLE = ["followUpState", "projectId", "customerId"] as const;

export interface FollowUpQueueRow {
  id: string;
  proformaNumber: string;
  /** FINANCIAL or TECHNICAL — the two have different destinations. */
  proformaType: string;
  customerId: string;
  customerName: string | null;
  projectId: string | null;
  projectCode: string | null;
  projectName: string | null;
  salesExpert: string | null;
  expectedCloseDateJalali: string | null;
  finalAmount: string;
  currency: string;
  status: string;
  outcome: ProformaOutcome;
  sentDateJalali: string | null;
  issueDateJalali: string | null;
  /** Days since the quotation went out — the age of the quote. */
  ageDays: number | null;
  followUpState: string;
  deferredUntilJalali: string | null;
  /** From the open follow-up task, which is the only source of these. */
  nextAction: string | null;
  /**
   * «شرح اقدام بعدی» — what the next chase is *for*.
   *
   * Carried because editing a recorded follow-up means editing the whole
   * thing, and the next action is half of it. Without this the form could show
   * its title and its date and silently drop the words the person typed.
   */
  nextActionDescription: string | null;
  nextActionDueDateJalali: string | null;
  /** «اولویت» of the next chase, so the edit form can show and change it. */
  nextActionPriority: string | null;
  nextActionAssignee: string | null;
  nextActionTaskId: string | null;
  lastFollowUpDateJalali: string | null;
  lastFollowUpResult: string | null;
  followUpHealth: FollowUpHealth;
}

export interface FollowUpSummary {
  dueToday: number;
  overdue: number;
  openWithoutNextAction: number;
  deferred: number;
  noResponse: number;
  openTotal: number;
  /** Optional health signal: sent more than a fortnight ago and still open. */
  olderThan14Days: number;
}

/**
 * Which quotations are in the queue at all.
 *
 * A document still in draft has not been sent to anybody, so there is nothing
 * to chase; a cancelled one, and one whose sale is over, are handled by the
 * outcome machinery and their follow-ups are closed automatically. What remains
 * is the set a sales desk actually works: sent, not cancelled, not finished.
 */
function queueWhere(q: ListQuery): Prisma.ProformaWhereInput {
  const and: Prisma.ProformaWhereInput[] = [followUpQueueWhere()];

  // The number, the customer and the job — which is how a salesperson refers to
  // a quotation. The document's own columns carry none of the last two.
  if (q.search) {
    const byNumber = (searchClause(q.search, ["proformaNumber"])?.OR ?? []) as Prisma.ProformaWhereInput[];
    and.push({
      OR: [
        ...byNumber,
        { customer: { is: { companyName: { contains: q.search } } } },
        { project: { is: { name: { contains: q.search } } } },
        { project: { is: { code: { contains: q.search } } } },
      ],
    });
  }

  if (q.filters.followUpState) and.push({ followUpState: q.filters.followUpState });
  if (q.filters.projectId) and.push({ projectId: q.filters.projectId });
  if (q.filters.customerId) and.push({ customerId: q.filters.customerId });

  return { AND: and };
}

const QUEUE_SELECT = {
  id: true, proformaNumber: true, status: true, isCancelled: true, currency: true,
  proformaType: true, technicalApprovedDateJalali: true,
  finalAmount: true, followUpState: true, deferredUntilJalali: true,
  issueDateJalali: true, sentDateJalali: true, customerId: true, projectId: true,
  customer: { select: { companyName: true } },
  project: { select: { code: true, name: true, salesExpert: true, expectedCloseDateJalali: true } },
  items: { select: { status: true } },
} satisfies Prisma.ProformaSelect;

/**
 * The queue, assembled on the server.
 *
 * Two reads, never one per row: the page of quotations, then **one** query for
 * every follow-up task belonging to that page. Joining these in the browser
 * would mean fetching every proforma and every task to answer a question about
 * twenty-five rows, which is the shape this codebase has spent the whole
 * migration removing.
 *
 * Nothing derived here is stored. `ageDays`, the next action and its date, the
 * last result and the health are all read back from the task and the proforma
 * every time, because a stored copy is a copy to keep in step.
 */
/**
 * Queue rows from proformas, in one pass.
 *
 * Extracted so the merged tasks board can ask for exactly one — the card that
 * says «ثبت نتیجه پیگیری» opens the same modal the follow-up screen does, and a
 * second, browser-side assembly of the same row is how the two come to disagree
 * about what a quotation's next action is. Two reads whatever the input size:
 * the proformas, then one query for every follow-up task belonging to them.
 */
async function buildQueueRows(
  rows: Prisma.ProformaGetPayload<{ select: typeof QUEUE_SELECT }>[],
  todayJalali: string,
): Promise<FollowUpQueueRow[]> {
  const db = getDb();
  const ids = rows.map((r) => r.id);
  const tasks = ids.length
    ? await db.task.findMany({
        where: { taskKind: "SALES_FOLLOW_UP", relatedToType: "proforma", relatedToId: { in: ids } },
        select: {
          id: true, relatedToId: true, title: true, status: true,
          // The next action's own words and urgency, for the edit form.
          description: true, priority: true,
          dueDateJalali: true, assignedToName: true,
          followUpResult: true, completedAtJalali: true,
        },
        orderBy: { createdAt: "asc" },
      })
    : [];

  const open = new Map<string, (typeof tasks)[number]>();
  const last = new Map<string, (typeof tasks)[number]>();
  for (const t of tasks) {
    const key = t.relatedToId!;
    if ((FINISHED_TASK_STATUSES as readonly string[]).includes(t.status)) {
      // The most recent completion wins; the list is in creation order.
      last.set(key, t);
    } else if (!open.has(key)) {
      open.set(key, t);
    }
  }

  return rows.map((row) => {
    const openTask = open.get(row.id) ?? null;
    const lastTask = last.get(row.id) ?? null;
    const followUpState = normalizeFollowUpState(row.followUpState);
    const health = followUpHealthOf(
      {
        followUpState,
        nextActionDueDateJalali: openTask?.dueDateJalali ?? null,
        hasOpenFollowUpTask: !!openTask,
        deferredUntilJalali: row.deferredUntilJalali,
      },
      todayJalali,
    );

    return {
      id: row.id,
      proformaNumber: row.proformaNumber,
      proformaType: row.proformaType,
      customerId: row.customerId,
      customerName: row.customer?.companyName ?? null,
      projectId: row.projectId,
      projectCode: row.project?.code ?? null,
      projectName: row.project?.name ?? null,
      salesExpert: row.project?.salesExpert ?? null,
      expectedCloseDateJalali: row.project?.expectedCloseDateJalali ?? null,
      finalAmount: row.proformaType === PROFORMA_TECHNICAL_TYPE ? "0" : String(row.finalAmount),
      currency: row.currency,
      status: row.status,
      outcome: getProformaOutcome(row as never),
      sentDateJalali: row.sentDateJalali,
      issueDateJalali: row.issueDateJalali,
      ageDays: quoteAgeDays(row.sentDateJalali ?? row.issueDateJalali, todayJalali),
      followUpState,
      deferredUntilJalali: row.deferredUntilJalali,
      nextAction: openTask?.title ?? null,
      nextActionDescription: openTask?.description ?? null,
      nextActionDueDateJalali: openTask?.dueDateJalali ?? null,
      nextActionPriority: openTask?.priority ?? null,
      nextActionAssignee: openTask?.assignedToName ?? row.project?.salesExpert ?? null,
      nextActionTaskId: openTask?.id ?? null,
      lastFollowUpDateJalali: lastTask?.completedAtJalali ?? null,
      lastFollowUpResult: lastTask?.followUpResult ?? null,
      followUpHealth: health,
    } satisfies FollowUpQueueRow;
  });
}

/**
 * The queue row for the proforma one follow-up task belongs to.
 *
 * The merged board raises a follow-up as a card like any other, and «ثبت نتیجه
 * پیگیری» there has to open exactly the form the follow-up screen opens — the
 * same modal, the same three questions. That modal takes a `FollowUpQueueRow`,
 * which is derived and not stored, so it is built here rather than assembled by
 * the browser out of what a task card happens to carry.
 *
 * Access is the **task's**, not the queue's. `listFollowUpQueue` needs the
 * `proformas` permission because it is a report across the whole sales desk;
 * this answers «the one you have been asked to do», so it is gated the way
 * `completeFollowUp` is — you must be its assignee, or hold the permission.
 * Otherwise somebody could be given a follow-up and be unable to open it.
 */
/**
 * Corrects what a completed follow-up recorded — including its decision.
 *
 * A follow-up spends its decision the moment it is completed: the state moves,
 * the replacement is raised, and the decision itself is stored nowhere. So a
 * chase recorded as «موکول به تاریخ دیگر» with the wrong date could not be
 * corrected **anywhere in the application** — not the date, not the decision,
 * not even by re-completing it, since the task is closed. Only the database
 * could change it. That is what was reported. This is the one correction path.
 *
 * Still deliberately **not** `completeFollowUp` with different arguments, and
 * the difference is exact: that function *closes* a chase and may *settle a
 * sale*, and neither may happen twice. This never touches the closed chase's
 * status and never writes an outcome — so a sale keeps the date the ranking
 * counts from, whatever is corrected here.
 *
 * What it does own is the decision's **consequences**, because those are the
 * decision: the quotation's follow-up state, its deferral date, and the
 * replacement task. They move together in one transaction or the queue, the
 * board column and the printed date disagree — which they already did, since
 * the deferral is stored both on the proforma (what the queue reads) and as
 * the replacement's due date (what «در انتظار مشتری» reads), and correcting one
 * left the other behind.
 */
export async function correctFollowUp(
  taskId: string,
  input: FollowUpCorrectionInput,
  user: AuthUser,
  todayJalali: string,
): Promise<
  | { ok: true; taskId: string; nextTaskId: string | null }
  | { ok: false; reason: string; code: "not-found" | "forbidden" | "invalid" }
> {
  const db = getDb();
  const task = await db.task.findUnique({
    where: { id: taskId },
    select: {
      id: true, taskKind: true, status: true, priority: true,
      assignedToUserId: true, assignedToName: true, createdByUserId: true,
      relatedToType: true, relatedToId: true,
      followUpResult: true, completionNote: true,
    },
  });
  if (!task || task.taskKind !== "SALES_FOLLOW_UP" || !task.relatedToId) {
    return { ok: false, reason: "پیگیری فروش یافت نشد.", code: "not-found" };
  }
  /*
   * The same two people a task belongs to, plus anybody who may see the sales
   * desk's own screen. Written out rather than reusing the queue's check
   * because a follow-up raised for somebody else is still theirs to correct.
   */
  const involved = task.assignedToUserId === user.id || task.createdByUserId === user.id;
  if (!involved && !hasPermission(user, "proformas")) {
    return { ok: false, reason: "این پیگیری به شما ارجاع نشده است.", code: "forbidden" };
  }
  /*
   * Only a closed one. An open follow-up has no recorded result to correct —
   * it is completed through `completeFollowUp`, which is what the same button
   * opens for it, and letting a result be written here would leave a quotation
   * with an answer and nothing chasing it.
   */
  if (!(FINISHED_TASK_STATUSES as readonly string[]).includes(task.status)) {
    return {
      ok: false,
      reason: "این پیگیری هنوز باز است؛ نتیجه آن با فرم «ثبت نتیجه پیگیری» ثبت می‌شود.",
      code: "invalid",
    };
  }

  const proformaId = task.relatedToId;
  const proforma = await db.proforma.findUnique({
    where: { id: proformaId },
    select: {
      id: true, proformaNumber: true, followUpState: true, deferredUntilJalali: true,
      projectId: true, proformaType: true,
      project: { select: { salesExpert: true } },
    },
  });
  if (!proforma) return { ok: false, reason: "پیش‌فاکتور یافت نشد.", code: "not-found" };
  const correctedApprovalRefusal = technicalApprovalRefusal(input.followUpResult, proforma.proformaType);
  if (correctedApprovalRefusal) return { ok: false, reason: correctedApprovalRefusal, code: "invalid" };

  /*
   * The replacement this chase raised, if it is still being chased.
   *
   * It is what tells NEXT_ACTION from TERMINAL — both leave the quotation OPEN
   * — so it is read before the decision is derived rather than after.
   */
  const openNext = await db.task.findFirst({
    where: {
      taskKind: "SALES_FOLLOW_UP", relatedToType: "proforma", relatedToId: proformaId,
      id: { not: taskId }, ...OPEN_TASK,
    },
    select: { id: true, priority: true, assignedToUserId: true, assignedToName: true },
    orderBy: { createdAt: "desc" },
  });

  const outcome = await outcomeOf(db as unknown as Prisma.TransactionClient, proformaId);
  const recorded = recordedDecision({
    followUpState: proforma.followUpState,
    hasOpenNextAction: !!openNext,
  });
  // The same pure rule the form runs, re-run here: n8n drives this endpoint too.
  const refusal = correctionRefusalReason(input, {
    recorded,
    outcomeIsTerminal: isTerminalOutcome(outcome),
  });
  if (refusal) return { ok: false, reason: refusal, code: "invalid" };

  const decision = input.decision ?? recorded;
  const followUpResult = toNullableString(input.followUpResult, 200)!;
  const completionNote = toNullableString(input.completionNote);
  const before = { ...task, followUpState: proforma.followUpState, deferredUntilJalali: proforma.deferredUntilJalali };

  /*
   * The assignee is resolved from a *name*, exactly as the completion does it:
   * an exact string comparison is not the same question (ی/ي, ک/ك, the two
   * digit sets), and a miss used to leave a chase assigned on the card and
   * belonging to nobody.
   */
  const assigneeName = toNullableString(input.nextAssignedToName, 200)
    ?? openNext?.assignedToName
    ?? proforma.project?.salesExpert
    ?? task.assignedToName;

  const nextTaskId = await db.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: taskId },
      data: { followUpResult, completionNote },
    });

    let replacementId: string | null = openNext?.id ?? null;

    if (decision === "NEXT_ACTION" || decision === "DEFER") {
      /*
       * The deferral lives in two places by design — the proforma's own column,
       * which the queue and the health badge read, and the replacement's due
       * date, which is what puts the card in «در انتظار مشتری» on the board —
       * so a correction writes both or the screens contradict each other.
       */
      const dueDate = decision === "DEFER"
        ? String(input.deferredUntil)
        : String(input.nextDueDate);
      const title = decision === "DEFER"
        ? (toNullableString(input.nextTitle, 200) ?? `پیگیری مجدد پیش‌فاکتور ${proforma.proformaNumber}`)
        : String(input.nextTitle);
      const assignee = await resolveAssignee(
        assigneeName, openNext?.assignedToUserId ?? task.assignedToUserId, tx,
      );
      const fields = {
        title,
        description: input.nextDescription != null ? String(input.nextDescription) : undefined,
        priority: toNullableString(input.nextPriority, 20) ?? openNext?.priority ?? task.priority,
        ...expandDateFields({ dueDate }, ["dueDate"]),
        assignedToUserId: assignee.assignedToUserId,
        assignedToName: assignee.assignedToName || task.assignedToName,
      };

      if (replacementId) {
        await tx.task.update({ where: { id: replacementId }, data: fields });
      } else {
        /*
         * A correction that *adds* a chase — «I recorded this as unanswered and
         * it was not». There is nothing else to raise one with: the closed task
         * cannot be completed a second time, and `reactivateFollowUp` would
         * make a chase unrelated to the answer being corrected.
         */
        const created = await tx.task.create({
          data: {
            ...fields,
            description: fields.description ?? completionNote ?? "",
            taskKind: "SALES_FOLLOW_UP",
            relatedToType: "proforma",
            relatedToId: proformaId,
            relatedToName: proforma.proformaNumber,
            status: TASK_TODO,
          } as Prisma.TaskUncheckedCreateInput,
        });
        replacementId = created.id;
      }
    } else if (replacementId) {
      /*
       * «عدم پاسخ» and «بدون اقدام بعدی» both mean nothing is chasing this
       * quotation, so a replacement raised by the decision being corrected is
       * **cancelled** rather than completed: it was never done, it should never
       * have been raised. A conditional `updateMany` so two overlapping saves
       * cancel it once.
       */
      await tx.task.updateMany({
        where: { id: replacementId, ...OPEN_TASK },
        data: {
          status: TASK_CANCELLED,
          ...expandDateFields({ completedAt: todayJalali }, ["completedAt"]),
        },
      });
      replacementId = null;
    }

    await tx.proforma.update({
      where: { id: proformaId },
      data: {
        followUpState: stateAfterDecision(decision),
        // Cleared unless this decision *is* the deferral, exactly as on the
        // completion: a quotation being actively chased must not keep a date
        // saying it is parked.
        ...(decision === "DEFER"
          ? expandDateFields({ deferredUntil: String(input.deferredUntil) }, ["deferredUntil"])
          : { deferredUntil: null, deferredUntilJalali: null }),
      },
    });

    /*
     * A result corrected *to* «تأیید پیشنهاد فنی» records the approval, and one
     * corrected *away* from it takes it back — unless another recorded chase
     * on the same document still says so. Only when either side names it, so
     * a typo corrected in an unrelated note costs nothing.
     */
    if (impliesTechnicalApproval(task.followUpResult) || impliesTechnicalApproval(followUpResult)) {
      if (await syncTechnicalApproval(tx, proformaId, todayJalali)) {
        await syncProjectStatus(tx, proforma.projectId, todayJalali, user);
      }
    }

    return replacementId;
  });

  await afterCommit("follow-up correction", async () => {
    const moved = decision !== recorded ? ` — تصمیم: ${recorded} ← ${decision}` : "";
    await logAction(
      {
        action: "UPDATE",
        module: "وظایف",
        entityId: taskId,
        description: `اصلاح پیگیری: ${task.followUpResult ?? "-"} ← ${followUpResult}${moved}`,
        beforeState: before,
      },
      user,
      todayJalali,
    );
  });

  return { ok: true, taskId, nextTaskId };
}

export async function followUpRowForTask(
  taskId: string,
  user: AuthUser,
): Promise<FollowUpQueueRow | "forbidden" | "not-found"> {
  const db = getDb();
  const task = await db.task.findUnique({
    where: { id: taskId },
    select: { id: true, taskKind: true, relatedToType: true, relatedToId: true, assignedToUserId: true },
  });
  if (!task || task.taskKind !== "SALES_FOLLOW_UP" || !task.relatedToId) return "not-found";
  if (task.assignedToUserId !== user.id && !hasPermission(user, "proformas")) return "forbidden";

  const proforma = await db.proforma.findUnique({
    where: { id: task.relatedToId },
    select: QUEUE_SELECT,
  });
  if (!proforma) return "not-found";

  const rows = await buildQueueRows([proforma], getTodayShamsi());
  return rows[0] ?? "not-found";
}

export async function listFollowUpQueue(
  q: ListQuery,
  user: AuthUser,
  extra: { health?: unknown } = {},
): Promise<
  | (ListResult<FollowUpQueueRow> & { summary: FollowUpSummary; truncated: boolean })
  | null
> {
  if (!hasPermission(user, "proformas")) return null;

  const db = getDb();
  const where = queueWhere(q);
  const todayJalali = getTodayShamsi();

  /*
   * The whole chaseable set, then sorted, then paged — in that order.
   *
   * It used to page first and sort the page afterwards, which quietly defeated
   * the screen: the rank is «عقب‌افتاده» before «امروز» before «بدون اقدام
   * بعدی», and that ordering only held *within* whichever twenty-five documents
   * happened to be the most recent. An overdue quotation from six months ago
   * sat on page three of a list whose entire purpose is to put it first. Worse,
   * filtering by a KPI card filtered the page while the counter still reported
   * the unfiltered total, so the header said one number and the table showed
   * another — which reads exactly like a missing record.
   *
   * The rank is derived from the open follow-up task, so no database can sort
   * by it. Bounded and flagged rather than unbounded, the same shape as the
   * supplier price history: the work happens on the server, with a limit, and
   * says when it hit it.
   */
  const candidates = await db.proforma.findMany({
    where,
    orderBy: { sentDate: "desc" },
    take: QUEUE_SCAN_LIMIT,
    select: QUEUE_SELECT,
  });
  const truncated = candidates.length === QUEUE_SCAN_LIMIT;

  const built = await buildQueueRows(candidates, todayJalali);

  /*
   * Operational order, not date order.
   *
   * The person opening this screen wants to know what to do now, so the rank is
   * the health: overdue, then due today, then the ones with no next step at
   * all, then what is coming, then what has been parked. Within a band the
   * earliest due date leads.
   */
  const filtered = typeof extra.health === "string" && extra.health && extra.health !== "all"
    ? built.filter((r) => r.followUpHealth === extra.health)
    : built;

  filtered.sort((a, b) => {
    const rank = healthRank(a.followUpHealth) - healthRank(b.followUpHealth);
    if (rank !== 0) return rank;
    const da = a.nextActionDueDateJalali ?? "9999/99/99";
    const dbb = b.nextActionDueDateJalali ?? "9999/99/99";
    if (da !== dbb) return da < dbb ? -1 : 1;
    return (a.sentDateJalali ?? "") < (b.sentDateJalali ?? "") ? -1 : 1;
  });

  // Paged after the ranking, and counted after the filter, so the header and
  // the table are describing the same set.
  const { skip, take } = paginationArgs(q);
  const page = filtered.slice(skip, skip + take);

  return {
    ...buildResult(page, filtered.length, q),
    truncated,
    summary: await followUpSummary(user, todayJalali),
  };
}

/* ---------------------- one project's follow-up story --------------------- */

/** One completed chase: what was done, when, and what came of it. */
export interface FollowUpHistoryEntry {
  taskId: string;
  title: string;
  completedAtJalali: string | null;
  result: string | null;
  note: string | null;
  assignee: string | null;
}

export interface ProjectFollowUpQuote {
  id: string;
  proformaNumber: string;
  /** FINANCIAL or TECHNICAL — a technical proposal is settled by approval. */
  proformaType: string;
  status: string;
  /**
   * A priced quotation's derived outcome, or a technical proposal's own status
   * (`technicalDocumentStatus`): its lines quote no prices, so an outcome read
   * off them says «ارسال شده» about a proposal already approved.
   */
  outcome: ProformaOutcome | TechnicalDocumentStatus;
  currency: string;
  finalAmount: string;
  sentDateJalali: string | null;
  issueDateJalali: string | null;
  ageDays: number | null;
  followUpState: string;
  deferredUntilJalali: string | null;
  /** True when the sale is decided, so no next action is wanted. */
  settled: boolean;
  followUpHealth: FollowUpHealth;
  nextAction: string | null;
  nextActionDueDateJalali: string | null;
  nextActionAssignee: string | null;
  nextActionTaskId: string | null;
  /** Every completed chase, most recent first. */
  history: FollowUpHistoryEntry[];
}

/**
 * One piece of the job's **ordinary** work, beside its sales chases.
 *
 * Reported as «علاوه بر پیگیری‌های فروش وظیفه‌های عمومی مربوط به پروژه رو هم
 * نشون بده»: a job's chases were on its own tab and everything else people had
 * agreed to do about it — ring the manufacturer, chase the customs broker,
 * send the drawings — was only on the board, mixed in with every other job in
 * the company. A tab that answers «what is happening on this project» and shows
 * one kind of work is answering half the question.
 */
export interface ProjectTaskRow {
  id: string;
  title: string;
  description: string | null;
  status: string;
  taskKind: string | null;
  priority: string | null;
  dueDateJalali: string | null;
  createdAt: string;
  assignedToName: string | null;
  createdByName: string | null;
  /** What it hangs off, in whichever language the writer used. */
  relatedToType: string | null;
  relatedToId: string | null;
  relatedToName: string | null;
  /** The quotation it belongs to, when it hangs off one of this job's. */
  proformaNumber: string | null;
  completionNote: string | null;
  completedAtJalali: string | null;
}

export interface ProjectFollowUpReport {
  projectId: string;
  quotes: ProjectFollowUpQuote[];
  /**
   * The job's own work that is not a chase already drawn above.
   *
   * Empty both when there is none and when this account may not read tasks —
   * which are not the same answer, so `tasksWithheld` says which. An empty list
   * reads as «there is nothing to do», the opposite of «you may not look»; the
   * stuck-work report draws that distinction for the same reason.
   */
  tasks: ProjectTaskRow[];
  tasksWithheld: boolean;
  /** The scan stopped at its bound; the oldest finished work is missing. */
  tasksTruncated: boolean;
  summary: {
    quotes: number;
    /** Still being chased — sent, not settled. */
    chaseable: number;
    settled: number;
    /** Chaseable, in play, and nobody is on it. The number to get to zero. */
    withoutNextAction: number;
    overdue: number;
    /** How many times anybody has chased anything on this job. */
    followUps: number;
    lastFollowUpDateJalali: string | null;
    lastFollowUpResult: string | null;
    /** Ordinary work on this job that nobody has finished. */
    openTasks: number;
  };
}

/**
 * Everything that has happened on one project's quotations, in one request.
 *
 * The queue screen answers «what should the sales desk do next, across the
 * company»; this answers «what has happened on *this* job», which is what
 * somebody opening a project wants — and it therefore includes the settled
 * quotations, which the queue deliberately excludes. A won document with three
 * recorded chases behind it is exactly the history being asked for.
 *
 * Two reads, never one per row: the project's quotations, then **one** query
 * for every follow-up task belonging to them. Nothing is stored — the age, the
 * next action, the last result and the health are read back every time, for the
 * same reason the queue does it.
 */
export async function projectFollowUpReport(
  projectId: string,
  user: AuthUser,
): Promise<ProjectFollowUpReport | null> {
  if (!hasPermission(user, "proformas")) return null;

  const db = getDb();
  const todayJalali = getTodayShamsi();

  const rows = await db.proforma.findMany({
    // Every document on the job, the technical proposals included: they are
    // chased toward their own destination and their history is this job's too.
    where: { projectId },
    orderBy: { issueDate: "desc" },
    select: QUEUE_SELECT,
  });

  const ids = rows.map((r) => r.id);
  const tasks = ids.length
    ? await db.task.findMany({
        where: { taskKind: "SALES_FOLLOW_UP", relatedToType: "proforma", relatedToId: { in: ids } },
        select: {
          id: true, relatedToId: true, title: true, status: true,
          dueDateJalali: true, assignedToName: true,
          followUpResult: true, completionNote: true, completedAtJalali: true,
        },
        orderBy: { createdAt: "asc" },
      })
    : [];

  const open = new Map<string, (typeof tasks)[number]>();
  const done = new Map<string, (typeof tasks)[number][]>();
  for (const t of tasks) {
    const key = t.relatedToId!;
    if ((FINISHED_TASK_STATUSES as readonly string[]).includes(t.status)) {
      done.set(key, [...(done.get(key) ?? []), t]);
    } else if (!open.has(key)) {
      open.set(key, t);
    }
  }

  const quotes = rows.map((row) => {
    const openTask = open.get(row.id) ?? null;
    const technicalStatus = row.proformaType === PROFORMA_TECHNICAL_TYPE
      ? technicalDocumentStatus({
        status: row.status, isCancelled: row.isCancelled,
        technicalApprovedDate: row.technicalApprovedDateJalali,
      })
      : null;
    const outcome = technicalStatus ?? getProformaOutcome(row as never);
    const followUpState = normalizeFollowUpState(row.followUpState);

    return {
      id: row.id,
      proformaNumber: row.proformaNumber,
      proformaType: row.proformaType,
      status: row.status,
      outcome,
      currency: row.currency,
      finalAmount: row.proformaType === PROFORMA_TECHNICAL_TYPE ? "0" : String(row.finalAmount),
      sentDateJalali: row.sentDateJalali,
      issueDateJalali: row.issueDateJalali,
      ageDays: quoteAgeDays(row.sentDateJalali ?? row.issueDateJalali, todayJalali),
      followUpState,
      deferredUntilJalali: row.deferredUntilJalali,
      // A won, lost or cancelled quotation needs no next action; «نیمه برنده»
      // is settled too, and a draft has not been sent to anybody.
      // A technical proposal is settled by its own answer — approved or
      // cancelled — and a draft one has not been sent to anybody.
      settled: technicalStatus
        ? technicalStatus !== "در انتظار تأیید فنی"
        : isTerminalOutcome(outcome)
          || !(CHASEABLE_OUTCOMES as readonly string[]).includes(outcome),
      followUpHealth: followUpHealthOf(
        {
          followUpState,
          nextActionDueDateJalali: openTask?.dueDateJalali ?? null,
          hasOpenFollowUpTask: !!openTask,
          deferredUntilJalali: row.deferredUntilJalali,
        },
        todayJalali,
      ),
      nextAction: openTask?.title ?? null,
      nextActionDueDateJalali: openTask?.dueDateJalali ?? null,
      nextActionAssignee: openTask?.assignedToName ?? row.project?.salesExpert ?? null,
      nextActionTaskId: openTask?.id ?? null,
      // Most recent first: the last thing that happened is the thing being
      // looked for, and the tasks arrive in creation order.
      history: [...(done.get(row.id) ?? [])].reverse().map((t) => ({
        taskId: t.id,
        title: t.title,
        completedAtJalali: t.completedAtJalali,
        result: t.followUpResult,
        note: t.completionNote,
        assignee: t.assignedToName,
      })),
    } satisfies ProjectFollowUpQuote;
  });

  const work = await projectTasks(projectId, quotes, user, db);

  const everyEntry = quotes.flatMap((q) => q.history)
    .filter((h) => !!h.completedAtJalali)
    .sort((a, b) => (a.completedAtJalali! < b.completedAtJalali! ? 1 : -1));

  return {
    projectId,
    quotes,
    tasks: work.tasks,
    tasksWithheld: work.withheld,
    tasksTruncated: work.truncated,
    summary: {
      quotes: quotes.length,
      chaseable: quotes.filter((q) => !q.settled).length,
      settled: quotes.filter((q) => q.settled).length,
      // Only the ones still in play: asking for a next action on a finished
      // sale is the fault the queue screen was corrected for.
      withoutNextAction: quotes.filter((q) => !q.settled && !q.nextActionTaskId).length,
      overdue: quotes.filter((q) => q.followUpHealth === "OVERDUE").length,
      followUps: quotes.reduce((sum, q) => sum + q.history.length, 0),
      lastFollowUpDateJalali: everyEntry[0]?.completedAtJalali ?? null,
      lastFollowUpResult: everyEntry[0]?.result ?? null,
      openTasks: work.tasks.filter(
        (t) => !(FINISHED_TASK_STATUSES as readonly string[]).includes(t.status),
      ).length,
    },
  };
}

/**
 * How much of a job's ordinary work one read may carry.
 *
 * Ordered **newest first** so a truncation loses the oldest finished work
 * rather than an arbitrary slice — the rule the demand analysis follows, and
 * the only direction that keeps the open work on the screen whatever the bound
 * does. The screen says so rather than quietly showing a short list.
 */
const PROJECT_TASK_SCAN_LIMIT = 200;

/**
 * The job's own work, minus the chases already drawn against its quotations.
 *
 * Three decisions.
 *
 * **Both spellings, always.** `relatedToType` is written in two languages — the
 * task form stores «پروژه» and every automated writer stores `"project"` — so a
 * query naming one finds exactly half the work and looks perfectly healthy
 * doing it. `relationSpellings` derives the list from the same map
 * `taskRelationKind` reads, which is what stops the query and the reader
 * disagreeing.
 *
 * **A quotation's work belongs to the job too.** A task raised against one of
 * this project's proformas — «کاتالوگ را برای مشتری بفرست» — is work on this
 * job, and leaving it out would hide it behind a document rather than showing
 * it where somebody is looking. What is *excluded* is only what is already on
 * the screen: a `SALES_FOLLOW_UP` on one of those quotations is drawn per
 * quote above, and drawing it again below would be one record in two places,
 * which is the merge this application keeps making rather than undoing.
 *
 * **`visibilityClause` is inside the query and never a filter afterwards.** A
 * task belongs to two people and `tasksAll` widens that; narrowing after the
 * read would leak the existence of work this account may not see, and it is
 * the reason this reads through the tasks module's own rule rather than
 * writing a second one here.
 */
async function projectTasks(
  projectId: string,
  quotes: readonly { id: string; proformaNumber: string }[],
  user: AuthUser,
  db: ReturnType<typeof getDb>,
): Promise<{ tasks: ProjectTaskRow[]; withheld: boolean; truncated: boolean }> {
  if (!hasPermission(user, "tasks")) {
    return { tasks: [], withheld: true, truncated: false };
  }

  const visibility = visibilityClause(user);
  const about: Prisma.TaskWhereInput[] = [
    { relatedToType: { in: relationSpellings("project") }, relatedToId: projectId },
  ];
  if (quotes.length) {
    about.push({
      relatedToType: { in: relationSpellings("proforma") },
      relatedToId: { in: quotes.map((q) => q.id) },
      // The chases on those documents are drawn per quote above; one record in
      // two places is the thing this tab exists to stop.
      NOT: { taskKind: FOLLOW_UP_KIND },
    });
  }

  const rows = await db.task.findMany({
    where: { AND: [{ OR: about }, ...(visibility ? [visibility as Prisma.TaskWhereInput] : [])] },
    orderBy: { createdAt: "desc" },
    take: PROJECT_TASK_SCAN_LIMIT + 1,
    select: {
      id: true, title: true, description: true, status: true, taskKind: true,
      priority: true, dueDateJalali: true, createdAt: true,
      assignedToName: true, createdByName: true,
      relatedToType: true, relatedToId: true, relatedToName: true,
      completionNote: true, completedAtJalali: true,
    },
  });

  const truncated = rows.length > PROJECT_TASK_SCAN_LIMIT;
  const numbers = new Map(quotes.map((q) => [q.id, q.proformaNumber]));

  return {
    truncated,
    withheld: false,
    tasks: rows.slice(0, PROJECT_TASK_SCAN_LIMIT).map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description ?? null,
      status: row.status,
      taskKind: row.taskKind ?? null,
      priority: row.priority ?? null,
      dueDateJalali: row.dueDateJalali ?? null,
      createdAt: row.createdAt.toISOString(),
      assignedToName: row.assignedToName ?? null,
      createdByName: row.createdByName ?? null,
      relatedToType: row.relatedToType ?? null,
      relatedToId: row.relatedToId ?? null,
      relatedToName: row.relatedToName ?? null,
      proformaNumber: taskRelationKind(row.relatedToType) === "proforma"
        ? numbers.get(String(row.relatedToId)) ?? null
        : null,
      completionNote: row.completionNote ?? null,
      completedAtJalali: row.completedAtJalali ?? null,
    })),
  };
}

/** Whole days between two Jalali dates, counted through the Gregorian pair. */
function quoteAgeDays(fromJalali: string | null, todayJalali: string): number | null {
  const parse = (s: string | null) => {
    const [y, m, d] = String(s ?? "").split("/").map(Number);
    if (!y || !m || !d) return null;
    const [gy, gm, gd] = jalaliToGregorian(y, m, d);
    // UTC throughout: a Date built from local midnight serialises as the
    // previous day on this UTC+03:30 host — see src/server/dates.ts.
    return Date.UTC(gy, gm - 1, gd);
  };
  const from = parse(fromJalali);
  const today = parse(todayJalali);
  if (from === null || today === null) return null;
  return Math.max(0, Math.round((today - from) / 86_400_000));
}

/**
 * The KPI counts, over every match rather than the page.
 *
 * Counted with `count` queries rather than by summing the page: a figure that
 * changes when you turn the page is not a figure anybody can act on. The two
 * that need the task table are expressed as relation filters so they stay one
 * round trip each.
 */
export async function followUpSummary(
  user: AuthUser,
  todayJalali: string,
): Promise<FollowUpSummary> {
  if (!hasPermission(user, "proformas")) {
    return {
      dueToday: 0, overdue: 0, openWithoutNextAction: 0,
      deferred: 0, noResponse: 0, openTotal: 0, olderThan14Days: 0,
    };
  }

  const db = getDb();
  const today = jalaliToDate(todayJalali);
  const fortnightAgo = jalaliToDate(addDaysToShamsi(todayJalali, -14));

  // The same set the list shows, or the cards count quotations the table below
  // them does not contain — and «بدون اقدام بعدی» would report every settled
  // document in the database as neglected.
  const active: Prisma.ProformaWhereInput = followUpQueueWhere();

  /*
   * The task side is asked of the task table, not through a relation.
   *
   * `Task.relatedToId` is a plain column rather than a foreign key — the table
   * serves five kinds of record — so there is no Prisma relation to filter
   * through and no join to lean on. The ids of the quotations currently being
   * chased are read once and the task questions are asked against that set.
   */
  const openProformas = await db.proforma.findMany({
    where: { ...active, followUpState: "OPEN" },
    select: { id: true },
  });
  const openIds = openProformas.map((r) => r.id);

  const openFollowUp = {
    taskKind: "SALES_FOLLOW_UP",
    relatedToType: "proforma",
    status: { notIn: [...FINISHED_TASK_STATUSES] },
  } satisfies Prisma.TaskWhereInput;
  const inOpenQueue = { relatedToId: { in: openIds } };

  const [dueToday, overdue, deferred, noResponse, olderThan14Days, chased] = await Promise.all([
    openIds.length
      ? db.task.count({ where: { ...openFollowUp, ...inOpenQueue, dueDate: today } })
      : Promise.resolve(0),
    openIds.length
      ? db.task.count({ where: { ...openFollowUp, ...inOpenQueue, dueDate: { lt: today } } })
      : Promise.resolve(0),
    db.proforma.count({ where: { ...active, followUpState: "DEFERRED" } }),
    db.proforma.count({ where: { ...active, followUpState: "NO_RESPONSE" } }),
    db.proforma.count({
      where: { ...active, followUpState: "OPEN", sentDate: { lt: fortnightAgo } },
    }),
    // Distinct quotations that have somebody on them: one row per proforma,
    // however many follow-ups it has collected.
    openIds.length
      ? db.task.findMany({
          where: { ...openFollowUp, ...inOpenQueue },
          select: { relatedToId: true },
          distinct: ["relatedToId"],
        })
      : Promise.resolve([] as { relatedToId: string | null }[]),
  ]);

  return {
    dueToday,
    overdue,
    // The health check with a target of zero: actively followed up, nothing
    // planned. Deferred and abandoned quotations are excluded because both are
    // decisions somebody made, and counting them as neglect would make the
    // figure impossible to drive to zero and therefore worth ignoring.
    openWithoutNextAction: Math.max(0, openIds.length - chased.length),
    deferred,
    noResponse,
    openTotal: openIds.length,
    olderThan14Days,
  };
}
