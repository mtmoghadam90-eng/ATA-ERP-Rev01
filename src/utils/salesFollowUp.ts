import type { ProformaOutcome } from "../server/proformaStatus";

/**
 * Chasing a quotation — the rules, with nothing that needs a database.
 *
 * ## Why this is a separate axis from the commercial outcome
 *
 * A proforma already has an outcome, and it is *derived*: won, part-won, lost,
 * cancelled or still running, computed from the line statuses and `isCancelled`
 * (`src/server/proformaStatus.ts`). That axis answers "how did the sale go".
 *
 * It cannot answer the question this file exists for, which is "is anybody
 * still chasing this, and if not, why not". A quotation sent three weeks ago
 * with nobody assigned to it and a quotation the customer explicitly asked us
 * to raise again after Nowruz have the *same* commercial outcome — «جاری» — and
 * are completely different situations for the sales desk. So follow-up gets its
 * own small state, and it deliberately spells only the three things the outcome
 * cannot: OPEN, DEFERRED, NO_RESPONSE. There is no WON, LOST, CANCELLED or
 * SUPERSEDED here; those exist already, one column away, and a second copy is
 * how two columns come to disagree about one fact.
 *
 * ## Where the next action lives
 *
 * Not on the proforma. The open `SALES_FOLLOW_UP` task related to it *is* the
 * next action, its due date, its assignee and its priority — one record, edited
 * on one screen. A `nextAction` column beside it would be a second copy of all
 * four, kept in step by hand.
 *
 * ## Who owns the chase
 *
 * `Project.salesExpert`, never the proforma's creator. A support engineer
 * routinely prepares the document for a job somebody else is selling, and
 * making the author the follow-up owner puts the chase on the wrong desk on the
 * day the model is meant to separate them.
 */

/* --------------------------------- states --------------------------------- */

export const FOLLOW_UP_STATES = ["OPEN", "DEFERRED", "NO_RESPONSE"] as const;
export type FollowUpState = (typeof FOLLOW_UP_STATES)[number];

export const FOLLOW_UP_STATE_LABELS: Record<FollowUpState, string> = {
  OPEN: "در حال پیگیری",
  DEFERRED: "موکول‌شده",
  NO_RESPONSE: "بدون پاسخ",
};

/** Anything unrecognised is treated as an active chase rather than dropped. */
export function normalizeFollowUpState(value: unknown): FollowUpState {
  const text = String(value ?? "").trim().toUpperCase();
  return (FOLLOW_UP_STATES as readonly string[]).includes(text)
    ? (text as FollowUpState)
    : "OPEN";
}

/* -------------------------------- task kind ------------------------------- */

/**
 * The kind whose board column is its **date** rather than its status word.
 *
 * Named once because three separate rules key on it — the completion flow that
 * refuses a bare tick, the duplicate check, and `taskBoardLane` — and a fourth
 * spelling of it is how they would come to disagree.
 */
export const FOLLOW_UP_KIND = "SALES_FOLLOW_UP";

export const FINANCIAL_FOLLOW_UP_KIND = "FINANCIAL_FOLLOW_UP";

export const TASK_KINDS = ["GENERAL", FOLLOW_UP_KIND, FINANCIAL_FOLLOW_UP_KIND] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_KIND_LABELS: Record<TaskKind, string> = {
  GENERAL: "وظیفه عمومی",
  SALES_FOLLOW_UP: "پیگیری فروش",
  FINANCIAL_FOLLOW_UP: "پیگیری مالی",
};

/**
 * Absent means GENERAL, and that is what makes the migration a no-op.
 *
 * Every task written before this feature existed has no kind, and none of them
 * is a sales follow-up: the automatic closing, the duplicate check and the
 * queue must all pass straight over them.
 */
export function normalizeTaskKind(value: unknown): TaskKind {
  const text = String(value ?? "").trim().toUpperCase();
  if (text === FOLLOW_UP_KIND || text === FINANCIAL_FOLLOW_UP_KIND) return text;
  return "GENERAL";
}

/* ------------------------------ task lifecycle ----------------------------- */

/**
 * The statuses that mean a task is over.
 *
 * Written as an **exclusion**, like `countsTowardBalance` on the ledger: the
 * automatic rules here ask "is one still open", and a status nobody anticipated
 * must read as still open — a forgotten follow-up is the failure this whole
 * feature exists to prevent, so the safe default is to keep chasing.
 */
export const FINISHED_TASK_STATUSES = ["انجام شده", "کنسل شده"] as const;

export function isTaskFinished(status: unknown): boolean {
  return (FINISHED_TASK_STATUSES as readonly string[]).includes(String(status ?? "").trim());
}

/* ---------------------------- terminal outcomes ---------------------------- */

/**
 * The outcomes that end the sale, and therefore end the chase.
 *
 * «نیمه برنده» is one of them, on the business's own reading: a document
 * reaches it when some lines were won and the rest were closed off, so its
 * fate is decided and there is nothing left to ask the customer. It was
 * treated as still-live at first — "part of it is still being sold" — which is
 * a plausible reading of the words and not how these documents are actually
 * used here.
 *
 * Note what the outcome rule does and does not distinguish: it returns
 * «نیمه برنده» whenever at least one line is won and not all are, which also
 * covers a document with lines still «جاری». Those are treated as settled too.
 * If a part-won quotation ever does need chasing for its remaining lines, this
 * is the constant to split — see `getProformaOutcome`.
 */
export const TERMINAL_OUTCOMES: readonly ProformaOutcome[] = [
  "تأیید شده (برنده)",
  "نیمه برنده",
  "باخته",
  "لغو شده",
];

export function isTerminalOutcome(outcome: unknown): boolean {
  return (TERMINAL_OUTCOMES as readonly string[]).includes(String(outcome ?? ""));
}

/**
 * The outcomes a follow-up queue is about at all.
 *
 * A quotation whose result is known needs no next action — that is what
 * "settled" means — so a won, part-won, lost or cancelled document has no
 * business on this screen, and asking somebody to plan a next step for one is
 * nonsense. «پیش‌نویس» is excluded for the opposite reason: it has not been sent
 * to anybody, so there is nothing yet to chase.
 *
 * What is left is exactly the two open outcomes: sent and awaiting an answer,
 * or running with nothing decided on any line.
 *
 * This is a *derived* value, so it cannot be a column filter — the server
 * builds the query with `outcomeWhere` (`src/server/proformaStatus.ts`), the
 * same machinery the proforma grid's status filter uses. Excluding by outcome
 * rather than by having swept the tasks is also what makes the screen correct
 * for documents that predate the feature: those were never swept and never
 * will be, and they must still not appear.
 */
export const CHASEABLE_OUTCOMES: readonly ProformaOutcome[] = [
  "ارسال شده",
  "جاری",
];

export function isChaseableOutcome(outcome: unknown): boolean {
  return (CHASEABLE_OUTCOMES as readonly string[]).includes(String(outcome ?? ""));
}

/** What is written on a follow-up task the system closes by itself. */
export const AUTO_CLOSE_NOTE = "پیگیری بسته شد؛ نتیجه نهایی پیش‌فاکتور مشخص شد.";

/* ------------------------- the follow-up result list ----------------------- */

/*
 * The three results that end a sale, named so the rule below and the list above
 * cannot drift into two spellings of the same sentence.
 */
export const RESULT_PURCHASE_CONFIRMED = "تأیید نهایی خرید";
export const RESULT_PURCHASE_CANCELLED = "لغو خرید توسط مشتری";
export const RESULT_LOST_TO_COMPETITOR = "واگذاری به رقیب (باخت)";

/**
 * The customer has accepted *what* is being offered — not yet the price.
 *
 * Deliberately **not** among the three above and not an `impliedSettlement`:
 * it moves no line, decides no outcome and closes nothing. What it does is
 * record `Proforma.technicalApprovedDate`, from which the project's status
 * reads «تأیید پیشنهاد فنی» and its stage «تهیه پیش‌فاکتور» — both derived,
 * because both columns are recomputed from the proformas on every write and a
 * value typed straight onto the project would be gone at the next save.
 */
export const RESULT_TECHNICAL_APPROVED = "تأیید پیشنهاد فنی";

/**
 * Two typings of one result, folded to one.
 *
 * The list is the company's own and is retyped by hand: «تایید» without the
 * hamza, ي for ی and a stray half-space are spelling, not a different answer,
 * and a rule keyed on the exact string would silently stop recording the
 * approval the day somebody edited the entry. A genuinely different wording
 * still does not match, which is the right way for it to degrade.
 */
export function resultKey(result: unknown): string {
  return String(result ?? "")
    .replace(/[\u0623\u0625\u0622]/g, "\u0627")
    .replace(/\u064A/g, "\u06CC")
    .replace(/\u0643/g, "\u06A9")
    .replace(/\u200C/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A technical proposal and a priced quotation are two documents, each with its
 * own destination.
 *
 * A technical proforma quotes no prices, so «برنده» and «بازنده» mean nothing
 * on it: it is written, sent, and then **approved technically** — or
 * cancelled. A financial one is what a customer buys from, and its destination
 * is the win. One project routinely carries both, each settled on its own
 * terms, which is why a technical document's status is its own short list here
 * rather than an outcome read off lines that describe no sale.
 */
export const TECHNICAL_DOCUMENT_STATUSES = [
  "پیش‌نویس", "در انتظار تأیید فنی", "تأیید فنی", "لغو شده",
] as const;
export type TechnicalDocumentStatus = (typeof TECHNICAL_DOCUMENT_STATUSES)[number];

export function technicalDocumentStatus(pf: {
  status?: string | null;
  isCancelled?: boolean | null;
  technicalApprovedDate?: string | Date | null;
}): TechnicalDocumentStatus {
  if (pf.isCancelled) return "لغو شده";
  if (pf.technicalApprovedDate) return "تأیید فنی";
  return pf.status === "ارسال شده" ? "در انتظار تأیید فنی" : "پیش‌نویس";
}

/**
 * Whether a technical proposal's lines say it was withdrawn.
 *
 * A technical proposal's status is read off the document (`technicalDocumentStatus`
 * reads `isCancelled`), never off its lines — a specification quotes no prices,
 * so a line outcome describes no sale. But the outcome modal is where people
 * close a document, and marking every line «لغو شده» there left the proposal on
 * «در انتظار تأیید فنی» for ever (reported). Every line cancelled is the one
 * line answer that means something for this kind of document: it was withdrawn.
 * No lines at all is not an answer, so it says nothing.
 */
export function technicalWithdrawnByLines(
  items: readonly { status?: string | null }[] | null | undefined,
): boolean {
  return !!items && items.length > 0 && items.every((i) => String(i.status ?? "").trim() === "لغو شده");
}

/**
 * Refused when the result names a technical approval and the document is not a
 * technical proposal.
 *
 * A financial quotation is approved by being **won**, which «تأیید نهایی خرید»
 * already records; accepting «تأیید پیشنهاد فنی» on one would give it a second,
 * weaker destination that no report reads. Absent is financial, as the NOT NULL
 * column's own default is.
 */
export function technicalApprovalRefusal(
  result: unknown,
  proformaType: string | null | undefined,
): string | null {
  if (!impliesTechnicalApproval(result)) return null;
  if (proformaType === "TECHNICAL") return null;
  return "نتیجهٔ «تأیید پیشنهاد فنی» فقط برای پیش‌فاکتور فنی ثبت می‌شود؛ "
    + "پیش‌فاکتور مالی با برنده شدن تأیید می‌شود (نتیجهٔ «تأیید نهایی خرید»).";
}

/**
 * Refused when a technical proposal is being settled as a sale.
 *
 * It quotes no prices, so there is nothing to win or lose on it: its answer is
 * the technical approval. Marking its lines «برنده» would count a specification
 * as a sale everywhere that reads line statuses.
 */
export function technicalSettlementRefusal(
  settleOutcome: unknown,
  proformaType: string | null | undefined,
): string | null {
  if (!settleOutcome || proformaType !== "TECHNICAL") return null;
  // A cancellation is the one answer a proposal can take: it withdraws the
  // offer (and with it any approval) without claiming a sale was won or lost.
  if (settleOutcome === "CANCELLED") return null;
  return "پیش‌فاکتور فنی برنده یا بازنده نمی‌شود؛ مقصد آن «تأیید پیشنهاد فنی» است.";
}

/** The refusal for an approval recorded with a next action still to come. */
export const TECHNICAL_APPROVAL_CLOSES =
  "با «تأیید پیشنهاد فنی» پیش‌فاکتور فنی به مقصد رسیده و از صف پیگیری خارج می‌شود؛ "
  + "«بدون اقدام بعدی» را انتخاب کنید. پیش‌فاکتور مالی جداگانه پیگیری می‌شود.";

/** Whether a recorded result says the technical proposal was approved. */
export function impliesTechnicalApproval(result: unknown): boolean {
  return resultKey(result) === resultKey(RESULT_TECHNICAL_APPROVED);
}


/**
 * What the customer said, as a controlled list.
 *
 * A user-editable `settings.dropdownItems.followUpResults`, managed by the same
 * settings screen as every other dropdown. It is still **not** a loss reason —
 * `settings.lossReasons` stays exactly where it is, and a loss reason is asked
 * for separately when a document is actually being marked lost.
 *
 * Three of these entries do carry a commercial meaning, and the rest carry
 * none. That distinction is the whole of `impliedSettlement` below: «تأیید
 * نهایی خرید» ends the sale, while «خرید به تعویق افتاد» and «عدم پاسخ» are
 * follow-up states and must never be read as one. The three decisive entries
 * only *suggest*; a person confirms before anything is written.
 */
export const DEFAULT_FOLLOW_UP_RESULTS = [
  "دریافت پیش‌فاکتور تأیید شد",
  "در حال بررسی فنی",
  RESULT_TECHNICAL_APPROVED,
  "در حال بررسی مالی/مدیریتی",
  "درخواست اصلاح قیمت",
  "درخواست اصلاح مشخصات یا تعداد",
  "زمان تصمیم خرید اعلام شد",
  "خرید به تعویق افتاد",
  "عدم پاسخ",
  // The three that end a sale. Kept last so the list still reads as a
  // conversation from first contact to decision.
  RESULT_PURCHASE_CONFIRMED,
  RESULT_PURCHASE_CANCELLED,
  RESULT_LOST_TO_COMPETITOR,
  "سایر",
];

/* ------------------- the commercial outcome, when there is one ------------- */

/**
 * What the sales desk can settle a quotation to from the follow-up screen.
 *
 * Deliberately the three a follow-up call can actually establish. «نیمه برنده»
 * is not here: a part-won document is decided line by line, which is what the
 * proforma's own outcome modal is for, and offering it as a single button would
 * mean guessing which lines the customer took.
 */
export const SETTLE_OUTCOMES = ["WON", "LOST", "CANCELLED"] as const;
export type SettleOutcome = (typeof SETTLE_OUTCOMES)[number];

export const SETTLE_OUTCOME_LABELS: Record<SettleOutcome, string> = {
  WON: "تأیید شده (برنده)",
  LOST: "باخته",
  CANCELLED: "لغو شده",
};

/**
 * The outcome a result suggests, or null when it suggests nothing.
 *
 * A **suggestion**, never an action: the screen asks before anything is
 * written, because the person on the call is the only one who knows whether
 * «تأیید نهایی خرید» meant the whole quotation or two lines of it.
 *
 * Matched against the default entries by name. A renamed entry simply stops
 * suggesting — the outcome can still be chosen by hand — which is the right way
 * for this to degrade: a wrong guess about a sale is worse than no guess.
 */
export function impliedSettlement(result: unknown): SettleOutcome | null {
  const text = String(result ?? "").trim();
  if (text === RESULT_PURCHASE_CONFIRMED) return "WON";
  if (text === RESULT_PURCHASE_CANCELLED) return "CANCELLED";
  if (text === RESULT_LOST_TO_COMPETITOR) return "LOST";
  return null;
}

/* -------------------- «عدم پاسخ»: a silence closes the sale ------------------ */

/**
 * The loss reason a quotation closed for silence is filed under.
 *
 * «بستن پیگیری به دلیل عدم پاسخ» used to move only `followUpState`: every line
 * stayed «جاری», so the project stayed «ارائه پیش‌فاکتور» with nothing chasing
 * it — a bucket of quotations and projects nobody could say anything about.
 * Now the decision **is** the close. A priced quotation becomes «باخته» —
 * the sale was not won, which is what lost means — under this reason, so
 * «چرا می‌بازیم» reads it apart from «قیمت» and «رقیب» and names no competitor.
 * It is not «لغو شده»: that is a document withdrawn, which a customer who
 * simply never answered has not done.
 */
export const NO_RESPONSE_LOSS_REASON = "عدم پاسخ مشتری";

/**
 * What «عدم پاسخ» writes onto the document.
 *
 * A technical proposal quotes no price and cannot be lost, so it is
 * **cancelled** — the offer withdrawn. Absent kind is financial, the column's
 * own default.
 */
export function noResponseSettlement(proformaType: string | null | undefined): {
  settleOutcome: SettleOutcome;
  settleLossReason: string | null;
} {
  return proformaType === "TECHNICAL"
    ? { settleOutcome: "CANCELLED", settleLossReason: null }
    : { settleOutcome: "LOST", settleLossReason: NO_RESPONSE_LOSS_REASON };
}

/**
 * The completion as it will be written: a «عدم پاسخ» decision on a live
 * document carries its settlement.
 *
 * Filled in on the server as well as by the form, because a caller that sends
 * the decision alone (n8n drives this endpoint) must not recreate the bucket.
 * An explicit loss reason the person chose is kept; a win is refused by
 * `completionRefusalReason`. A document already decided is left alone — there
 * is nothing to settle twice.
 */
export function withNoResponseSettlement(
  input: FollowUpCompletionInput,
  proformaType: string | null | undefined,
  outcomeIsTerminal: boolean,
): FollowUpCompletionInput {
  if (input.decision !== "NO_RESPONSE" || outcomeIsTerminal) return input;
  const closing = noResponseSettlement(proformaType);
  return {
    ...input,
    settleOutcome: closing.settleOutcome,
    settleLossReason: closing.settleOutcome === "LOST"
      ? (String(input.settleLossReason ?? "").trim() || closing.settleLossReason)
      : null,
  };
}

/** Whether a row is one of the quotations the old «عدم پاسخ» left undecided. */
export function isStrandedNoResponse(row: {
  followUpState?: string | null;
  outcome?: string | null;
}): boolean {
  return normalizeFollowUpState(row.followUpState) === "NO_RESPONSE" && !isTerminalOutcome(row.outcome);
}

/* --------------------------------- health --------------------------------- */

/**
 * How a row of the queue is doing, and therefore where it sorts.
 *
 * The order is the order the sales desk should work in, which is why it is one
 * ranked list rather than a set of independent flags: overdue first, then what
 * is due today, then the quotations nobody has planned a next step for — that
 * last one being the health check the whole screen exists for, because a
 * quotation with no next action is exactly the one that gets forgotten.
 */
export const FOLLOW_UP_HEALTH = [
  "OVERDUE",
  "DUE_TODAY",
  "NO_NEXT_ACTION",
  "UPCOMING",
  "DEFERRED",
  "NO_RESPONSE",
] as const;
export type FollowUpHealth = (typeof FOLLOW_UP_HEALTH)[number];

export const FOLLOW_UP_HEALTH_LABELS: Record<FollowUpHealth, string> = {
  OVERDUE: "عقب‌افتاده",
  DUE_TODAY: "پیگیری امروز",
  NO_NEXT_ACTION: "بدون اقدام بعدی",
  UPCOMING: "پیگیری آینده",
  DEFERRED: "موکول‌شده",
  NO_RESPONSE: "بدون پاسخ",
};

/** Operational order: the first thing in this list is the first thing to do. */
export function healthRank(health: FollowUpHealth): number {
  const at = FOLLOW_UP_HEALTH.indexOf(health);
  return at === -1 ? FOLLOW_UP_HEALTH.length : at;
}

export interface FollowUpRowState {
  followUpState: FollowUpState;
  /** Jalali `YYYY/MM/DD` of the open follow-up task, or null when there is none. */
  nextActionDueDateJalali: string | null;
  /** True when an unfinished SALES_FOLLOW_UP task exists for this proforma. */
  hasOpenFollowUpTask: boolean;
  /** Jalali `YYYY/MM/DD`, from DEFERRED. */
  deferredUntilJalali?: string | null;
}

/**
 * Classifies one row.
 *
 * Two decisions worth stating. **A deferred quotation is not overdue** while its
 * date is still ahead — that is the entire point of deferring, and letting the
 * open task it carries mark it overdue would put it back in front of the person
 * who agreed to leave it alone. Once the date arrives it rejoins the ordinary
 * ranking, so nothing is deferred for ever. And **a quotation with no open task
 * is not "fine"**: it has no next step, which is worse than a late one, so it
 * ranks above what is merely upcoming.
 */
export function followUpHealthOf(row: FollowUpRowState, todayJalali: string): FollowUpHealth {
  if (row.followUpState === "NO_RESPONSE") return "NO_RESPONSE";

  if (row.followUpState === "DEFERRED") {
    const until = row.deferredUntilJalali ?? null;
    // Still inside the agreed pause. Past it, the deferral has expired and the
    // row is judged like any other.
    if (until && until > todayJalali) return "DEFERRED";
  }

  if (!row.hasOpenFollowUpTask || !row.nextActionDueDateJalali) return "NO_NEXT_ACTION";
  if (row.nextActionDueDateJalali < todayJalali) return "OVERDUE";
  if (row.nextActionDueDateJalali === todayJalali) return "DUE_TODAY";
  return "UPCOMING";
}

/**
 * The health check the dashboard reports a target of zero for.
 *
 * An actively followed quotation with nothing planned. Deferred and abandoned
 * ones are excluded on purpose: both are decisions somebody made, and counting
 * them as neglect would make the figure impossible to drive to zero and
 * therefore worth ignoring.
 */
export function isOpenWithoutNextAction(row: FollowUpRowState): boolean {
  return row.followUpState === "OPEN" && !row.hasOpenFollowUpTask;
}

/* ------------------------------ the decisions ------------------------------ */

/**
 * What the person completing a follow-up says happens next.
 *
 * `TERMINAL` is only offered when the proforma's derived outcome already says
 * the sale is over — the commercial close belongs to the outcome machinery and
 * is not re-decided here.
 */
export const FOLLOW_UP_DECISIONS = ["NEXT_ACTION", "DEFER", "NO_RESPONSE", "TERMINAL"] as const;
export type FollowUpDecision = (typeof FOLLOW_UP_DECISIONS)[number];

export interface FollowUpCompletionInput {
  decision: FollowUpDecision;
  followUpResult?: string | null;
  completionNote?: string | null;
  /** NEXT_ACTION: the task to raise in place of this one. */
  nextTitle?: string | null;
  /**
   * What the next chase is actually for, in the person's own words.
   *
   * A title is «پیگیری پیش‌فاکتور ۱۴۰۴-۱۲», which every follow-up on the
   * document shares; what has to be done next — «قیمت رقیب را بگیر و تخفیف
   * ۵٪ را پیشنهاد کن» — had nowhere to go, so it was written into the note
   * about the call that just happened and read on the wrong card.
   *
   * Absent is not the same as empty: a caller that does not send the field at
   * all (n8n drives this endpoint too) keeps the old behaviour of carrying the
   * completion note forward as the new task's description, while an empty box
   * on the form is a person saying there is nothing more to add.
   */
  nextDescription?: string | null;
  nextDueDate?: string | null;
  nextAssignedToName?: string | null;
  /**
   * How urgent the next chase is.
   *
   * Absent inherits the chase being closed, which is what happened to every
   * follow-up before this existed — so a quotation first chased as «فوری» kept
   * raising «فوری» tasks for ever, and one raised as «پایین» never got more
   * urgent however long the customer sat on it.
   */
  nextPriority?: string | null;
  /** DEFER: the day the customer asked to be approached again. */
  deferredUntil?: string | null;
  /**
   * The commercial outcome to write onto the proforma along with this result.
   *
   * Absent means «only record what the customer said» — the previous and still
   * the default behaviour. Present, it is a person's explicit answer to the
   * question the screen asked, never something a result string decided on its
   * own.
   */
  settleOutcome?: SettleOutcome | null;
  /** LOST only: which of `settings.lossReasons` this was. */
  settleLossReason?: string | null;
}

/**
 * Why a completion cannot be recorded, in Persian, or null when it can.
 *
 * Pure, and shared by the modal and the route: the form should not be able to
 * submit something the server will refuse, and the server must not rely on the
 * form having checked.
 */
export function completionRefusalReason(
  input: FollowUpCompletionInput,
  context: { todayJalali: string; outcomeIsTerminal: boolean },
): string | null {
  if (!(FOLLOW_UP_DECISIONS as readonly string[]).includes(input.decision)) {
    return "تصمیم پیگیری نامعتبر است.";
  }
  if (!String(input.followUpResult ?? "").trim()) {
    return "ثبت نتیجه پیگیری الزامی است.";
  }

  /*
   * An approval is the technical proposal reaching its destination, and the
   * document then leaves every follow-up screen (`pendingTechnicalWhere`, and
   * the project tab marks it settled) — so a next action raised with it would
   * be a chase nobody could reach from anywhere. It closes with «بدون اقدام
   * بعدی»; the priced quotation beside it is chased as a document of its own.
   */
  if (impliesTechnicalApproval(input.followUpResult) && input.decision !== "TERMINAL") {
    return TECHNICAL_APPROVAL_CLOSES;
  }

  if (input.decision === "NEXT_ACTION") {
    if (!String(input.nextTitle ?? "").trim()) return "عنوان اقدام بعدی الزامی است.";
    if (!String(input.nextDueDate ?? "").trim()) return "تاریخ اقدام بعدی الزامی است.";
  }

  if (input.decision === "NO_RESPONSE" && input.settleOutcome === "WON") {
    return "پیش‌فاکتوری که مشتری به آن پاسخ نداده برنده ثبت نمی‌شود.";
  }

  if (input.decision === "DEFER") {
    const until = String(input.deferredUntil ?? "").trim();
    if (!until) return "تاریخ پیگیری مجدد الزامی است.";
    // A deferral into the past is not a deferral: it would come back overdue
    // the moment it was saved, which is not what the customer asked for.
    if (until <= context.todayJalali) return "تاریخ پیگیری مجدد باید در آینده باشد.";
  }

  if (input.settleOutcome) {
    if (!(SETTLE_OUTCOMES as readonly string[]).includes(input.settleOutcome)) {
      return "وضعیت تجاری انتخاب‌شده نامعتبر است.";
    }
    /*
     * Nothing to settle twice. A won or lost document reaching this screen is
     * already decided, and writing the outcome again would re-stamp every line
     * — and, on a won one, re-date the sale that customer-value ranking counts.
     */
    if (context.outcomeIsTerminal) {
      return "نتیجه تجاری این پیش‌فاکتور قبلاً مشخص شده است.";
    }
    /*
     * A loss is the one outcome that has to say why.
     *
     * The project's own loss reason is derived from these lines — it is no
     * longer typed a second time on the project form — so a document settled as
     * «باخته» with the box left empty is a lost job whose reason nothing else
     * can supply, and «چرا پروژه‌ها را می‌بازیم» comes back blank for it.
     * A win and a cancellation carry no reason by design.
     */
    if (input.settleOutcome === "LOST" && !String(input.settleLossReason ?? "").trim()) {
      return "برای ثبت باخت، انتخاب دلیل باخت الزامی است.";
    }
  }

  /*
   * «بدون اقدام بعدی» needs a settled sale — and settling it *here* counts.
   *
   * The check used to read only the outcome as it stands, so the option was
   * greyed out at exactly the moment it was wanted: the call where the customer
   * confirms the purchase is the call after which no next action is needed.
   */
  // A technical proposal approved on this call has reached its own destination,
  // so no next action is owed on it either — the priced quotation beside it is
  // chased as a document of its own. (Refused outright on a financial document,
  // by `technicalApprovalRefusal`, before this is ever asked.)
  if (input.decision === "TERMINAL" && !context.outcomeIsTerminal && !input.settleOutcome
    && !impliesTechnicalApproval(input.followUpResult)) {
    return "بستن پیگیری بدون اقدام بعدی فقط وقتی ممکن است که نتیجه نهایی پیش‌فاکتور مشخص شده باشد"
      + " یا هم‌زمان در همین فرم ثبت شود.";
  }

  return null;
}

/**
 * The follow-up state a decision leaves the proforma in.
 *
 * TERMINAL keeps OPEN deliberately: the chase ended because the *sale* ended,
 * which the outcome already records. Writing NO_RESPONSE there would claim the
 * customer went quiet on a quotation they had just approved.
 */
export function stateAfterDecision(decision: FollowUpDecision): FollowUpState {
  if (decision === "DEFER") return "DEFERRED";
  if (decision === "NO_RESPONSE") return "NO_RESPONSE";
  return "OPEN";
}

/**
 * What a *parked* quotation becomes when its open chase is moved to a new day.
 *
 * A deferral is one date stored in two places, on purpose: `deferredUntil` on
 * the proforma, which is what `followUpHealthOf` reads to decide the quotation
 * is still inside the agreed pause, and the open chase's own due date, which is
 * what puts the card in «در انتظار مشتری» on the board. Correcting the closed
 * chase moves both — but the *open* one can be moved from two other places, the
 * edit form and the board's «کشیدن به جلو», and both moved the task alone.
 *
 * So a chase pulled onto somebody's plate today sat in «در حال انجام» while the
 * sales queue went on reporting the quotation as parked and **hid it from the
 * overdue list** until the old date came round; pushing the date back had the
 * mirror fault, un-parking it early. The board's own comment claimed the two
 * agreed. They did not.
 *
 * Two rules, and the second is the one worth being deliberate about:
 *
 *  * **Only a quotation that is actually DEFERRED follows.** A next action
 *    raised for next Tuesday also has a future due date, and the quotation is
 *    OPEN — correctly, because «موکول» means the customer asked us to wait,
 *    which is a statement about them and not about a date. Treating every
 *    forward-dated chase as a deferral would park half the queue.
 *  * **A pause that has arrived is not a pause.** Moved to today or earlier,
 *    the deferral is over and the quotation goes back to OPEN with the date
 *    cleared — which is exactly what pulling a card forward means, and leaving
 *    a stale date behind is what hid the row.
 *
 * `null` means «nothing to write», so the ordinary case costs no extra query.
 */
export function deferralAfterChaseMoved(
  followUpState: FollowUpState | string | null | undefined,
  newDueDateJalali: string | null | undefined,
  todayJalali: string,
): { followUpState: FollowUpState; deferredUntil: string | null } | null {
  if (normalizeFollowUpState(followUpState) !== "DEFERRED") return null;
  const due = String(newDueDateJalali ?? "").trim();
  if (!due) return null;
  return due > String(todayJalali ?? "").trim()
    ? { followUpState: "DEFERRED", deferredUntil: due }
    : { followUpState: "OPEN", deferredUntil: null };
}

/**
 * Which decision a *recorded* follow-up was completed with.
 *
 * Nothing stores it — `completeFollowUp` spends the decision immediately and
 * keeps only its consequences — so correcting one has to read it back out of
 * the state it left behind. That is exact, and it is the inverse of
 * `stateAfterDecision` plus one bit: DEFER and NO_RESPONSE each own a state of
 * their own, while NEXT_ACTION and TERMINAL both leave the quotation OPEN and
 * are told apart by whether a replacement is still being chased. `test:rules`
 * holds the round trip over every decision.
 *
 * Deriving it rather than adding a column is the rule this codebase keeps: a
 * second copy of «what was decided» is how two records come to disagree, and
 * this one would be written once and read months later.
 */
export function recordedDecision(facts: {
  followUpState?: FollowUpState | string | null;
  /** True while the chase raised a replacement that is still open. */
  hasOpenNextAction: boolean;
}): FollowUpDecision {
  const state = normalizeFollowUpState(facts.followUpState);
  if (state === "DEFERRED") return "DEFER";
  if (state === "NO_RESPONSE") return "NO_RESPONSE";
  return facts.hasOpenNextAction ? "NEXT_ACTION" : "TERMINAL";
}

/**
 * Correcting what a completed follow-up recorded.
 *
 * Every field a person filled in on the completion form is history somebody
 * may need to fix — a result picked in a hurry, a note, and above all **the
 * decision and its date**: «خرید به تعویق افتاد تا فلان تاریخ» with the wrong
 * date had no correction anywhere in the application, which is how this was
 * reported. Only the database could change it.
 *
 * `decision` is **absent = «not edited»**, the same distinction `syncChildren`
 * draws, because most corrections are a typo in the note and re-sending a
 * decision that was merely displayed would rewrite the quotation's state on
 * every save.
 *
 * The settlement is deliberately not here. A correction may move what is
 * *chasing* a quotation; it may not re-date a sale the customer-value ranking
 * counts from, which is why a settled quotation accepts a corrected result and
 * refuses a changed decision.
 */
export interface FollowUpCorrectionInput {
  followUpResult?: string | null;
  completionNote?: string | null;
  /** Absent means the recorded decision stands. */
  decision?: FollowUpDecision | null;
  /** DEFER: the day the customer asked to be left until. */
  deferredUntil?: string | null;
  /** NEXT_ACTION: the replacement, created if the correction needs one. */
  nextTitle?: string | null;
  nextDescription?: string | null;
  nextDueDate?: string | null;
  nextAssignedToName?: string | null;
  nextPriority?: string | null;
}

/**
 * The same rule the correcting form runs and the server re-runs.
 *
 * The form must not be able to submit what the server would refuse, and the
 * server must never trust that it did not — n8n drives the same endpoint.
 */
export function correctionRefusalReason(
  input: FollowUpCorrectionInput,
  ctx: { recorded: FollowUpDecision; outcomeIsTerminal: boolean },
): string | null {
  if (!String(input.followUpResult ?? "").trim()) return "ثبت نتیجه پیگیری الزامی است.";

  const decision = input.decision ?? ctx.recorded;
  // Corrected *to* an approval, the chase closes for the reason the completion
  // does — and «بدون اقدام بعدی» is then the one decision allowed, not refused.
  if (impliesTechnicalApproval(input.followUpResult)) {
    return decision === "TERMINAL" ? null : TECHNICAL_APPROVAL_CLOSES;
  }
  /*
   * A settled sale is corrected in its words and not in its plan.
   *
   * Moving the decision here would put a chase back on a won, lost or
   * cancelled quotation — which `reactivateFollowUp` refuses outright — or
   * take one off a document the sweep has already closed. The result and the
   * note stay editable, because those are what somebody actually mistypes.
   */
  if (ctx.outcomeIsTerminal && decision !== ctx.recorded) {
    return "نتیجه تجاری این پیش‌فاکتور نهایی شده است؛ فقط نتیجه و یادداشت پیگیری قابل اصلاح‌اند.";
  }
  /*
   * «بدون اقدام بعدی» is not something a correction may *choose*: it says the
   * sale is already over, and that is the outcome's answer rather than this
   * form's. Recorded, it stands; picked here on a live quotation it would
   * leave the document with nothing chasing it and nothing saying why.
   */
  if (decision === "TERMINAL" && !ctx.outcomeIsTerminal) {
    return "تا وقتی نتیجه تجاری پیش‌فاکتور نهایی نشده، «بدون اقدام بعدی» انتخاب‌شدنی نیست.";
  }
  /*
   * «عدم پاسخ» now closes the sale, and a correction never settles one — so it
   * cannot be *chosen* here on a live quotation, where it would recreate the
   * undecided bucket it was changed to end. The open chase is completed with it
   * instead, which asks the question properly.
   */
  if (decision === "NO_RESPONSE" && decision !== ctx.recorded && !ctx.outcomeIsTerminal) {
    return "بستن به دلیل عدم پاسخ با ثبت نتیجهٔ پیگیری باز انجام می‌شود، نه با اصلاح پیگیری بسته‌شده.";
  }
  if (decision === "DEFER" && !String(input.deferredUntil ?? "").trim()) {
    return "تاریخ پیگیری مجدد را وارد کنید.";
  }
  if (decision === "NEXT_ACTION") {
    if (!String(input.nextTitle ?? "").trim()) return "عنوان اقدام بعدی الزامی است.";
    if (!String(input.nextDueDate ?? "").trim()) return "تاریخ اقدام بعدی الزامی است.";
  }
  return null;
}

/* -------------------------------- timeline -------------------------------- */

/**
 * The sentence that goes on the project's timeline.
 *
 * The task stays the structured record — the result, the note, the dates, who
 * it was on — and this is the human-readable half somebody scrolling the
 * project reads. Deliberately one place, so the two halves cannot describe the
 * same follow-up differently.
 */
export function followUpActivityText(entry: {
  proformaNumber: string;
  followUpResult?: string | null;
  completionNote?: string | null;
  nextTitle?: string | null;
  nextDueDateJalali?: string | null;
  deferredUntilJalali?: string | null;
  decision: FollowUpDecision;
}): string {
  // Who made the call and what the customer said, in one line: «— result»
  // alone read as a heading with nobody behind it.
  const head = `پیگیری پیش‌فاکتور ${entry.proformaNumber} توسط {actor} ثبت شد${
    entry.followUpResult ? `؛ نتیجه: ${entry.followUpResult}` : ""
  }`;

  const lines = [head];
  const note = String(entry.completionNote ?? "").trim();
  if (note) lines.push(`شرح: ${note}`);

  if (entry.decision === "NEXT_ACTION" && entry.nextTitle) {
    lines.push(
      `اقدام بعدی: «${entry.nextTitle}»${
        entry.nextDueDateJalali ? ` تا ${entry.nextDueDateJalali}` : ""
      }`,
    );
  } else if (entry.decision === "DEFER" && entry.deferredUntilJalali) {
    lines.push(`پیگیری تا ${entry.deferredUntilJalali} موکول شد.`);
  } else if (entry.decision === "NO_RESPONSE") {
    lines.push("پیگیری به دلیل عدم پاسخ مشتری بسته شد و پیش‌فاکتور تعیین تکلیف شد.");
  } else if (entry.decision === "TERMINAL") {
    lines.push("پیگیری بسته شد؛ نتیجه نهایی پیش‌فاکتور مشخص شده است.");
  }

  return lines.join("\n");
}

/* --------------------------------- copying -------------------------------- */

export const COPY_MODES = ["INDEPENDENT", "NEW_VERSION"] as const;
export type CopyMode = (typeof COPY_MODES)[number];

/**
 * Why a revision cannot be created from this document, or null.
 *
 * One rule, and it is about keeping the chain a chain: if A already has B as
 * its revision, a second revision of A would fork the history and neither
 * branch would be "the current one". The revision is made from B instead, which
 * is what the person almost always means anyway.
 */
export function versionRefusalReason(source: {
  proformaNumber?: string | null;
  nextVersionNumber?: string | null;
}): string | null {
  if (source.nextVersionNumber) {
    return `این پیش‌فاکتور قبلاً نسخه جدیدی دارد (${source.nextVersionNumber}). نسخه بعدی را از روی همان بسازید.`;
  }
  return null;
}

/* ------------------- settling and the activity category ------------------- */

/** What the screen needs to ask about closing the proforma activity category. */
export interface SettlementCategoryPrompt {
  projectId: string;
  categoryName: string;
  message: string;
}

const SETTLE_SENTENCE: Record<SettleOutcome, string> = {
  WON: "تایید شد (برنده)",
  LOST: "باخته شد",
  CANCELLED: "لغو شد",
};

/**
 * The question to ask after a follow-up settled a quotation.
 *
 * Settling a sale from the follow-up form is the *same event* as settling it in
 * the proforma's own outcome modal — every line is stamped, the project's
 * status is re-derived, the customer-value ranking is rescheduled — and that
 * modal has always gone on to ask whether the project's «پیش‌فاکتور» activity
 * category is finished with. Reaching the same state through the other door
 * asked nothing, so a job could be won and its activity category left open for
 * ever with nobody to notice.
 *
 * Null in the two cases where there is nothing to ask:
 *  - nothing was settled (the ordinary «فقط نتیجه ثبت شود»), and
 *  - the quotation belongs to no project, so there is no category to close.
 *
 * It builds the prompt and does not close anything: the answer is a person's,
 * and `useCategoryCompletion` is what acts on it.
 */
export function settlementCategoryPrompt(
  result: {
    settledOutcome?: SettleOutcome | null;
    projectId?: string | null;
    proformaNumber?: string | null;
  },
  categoryName: string,
): SettlementCategoryPrompt | null {
  const outcome = result.settledOutcome;
  if (!outcome || !SETTLE_SENTENCE[outcome]) return null;
  if (!result.projectId) return null;

  const number = String(result.proformaNumber ?? "").trim();
  const subject = number ? `پیش‌فاکتور ${number}` : "این پیش‌فاکتور";
  return {
    projectId: result.projectId,
    categoryName,
    message: `${subject} از طریق ثبت نتیجه پیگیری ${SETTLE_SENTENCE[outcome]}. `
      + "آیا می‌خواهید وضعیت فعالیت‌های پیش‌فاکتور این پروژه را به «اتمام کار» تغییر دهید؟",
  };
}
