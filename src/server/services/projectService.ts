import { randomUUID } from "node:crypto";
import { isAdvisorRowKey } from "../../utils/proformaAdvisorScope";
import { lineEvidence } from "../../utils/agentHandoff";
import { normalizeTagNumbers } from '../../utils/tagNumbers';
import { projectOutcomeNotesData, type ProjectOutcomeNotes } from "../../utils/projectOutcomeNotes";
import { Prisma } from "@prisma/client";
import { getDb } from "../db";
import { GROUP_CLOSED } from "../../utils/workBoard";
import { ListQuery, ListResult, buildResult, paginationArgs, searchClause } from "../listing";
import { AuthUser, hasPermission } from "../auth";
import { expandDateFields, jalaliRangeFilter, jalaliToDate, normalizeJalali } from "../dates";
import { fromJsonColumn, syncChildren, toJsonColumn, toNullableString, toNumber } from "../childSync";
import { scrubProductRefs } from "../refIntegrity";
import { deriveProjectStage, resolveStage } from "../../utils/projectStage";
import { isCommissionBasis } from "../../utils/referralCommission";
import { PROFORMA_SENT_STATUS, PROJECT_STATUS_NEW, afterSalesIsOpen, inquiryWorkflowStatus } from "../../utils/moduleStatuses";
import { statusChangeColumns } from "../../utils/statusDwell";
import { scheduleProjectStageTrigger } from "./projectStageEvents";
import { isWonStatus, notTechnical } from "../proformaStatus";
import { summarizeProject, summarizeProjects } from "./projectSummary";
// The custom-field clause is identical for every module; defined once with customers.
import { customFieldClause } from "./customerService";
import { logAction } from "./auditService";
import { runMilestoneRules } from "./milestoneAutomation";
import { notifyModuleResponsible } from "./notificationService";
import { processWorkflowRules } from "./workflowService";
import { addActivity, upsertCategoryGroup } from "./activityService";
import { afterCommit } from "../afterCommit";
import { loadSettings } from "../settings";
import { findRequestReviewCategory, requestReviewEntry } from "../../utils/requestReview";

/**
 * Project data access.
 *
 * Projects are the sales opportunities the whole app hangs off, so this is the
 * busiest list in the system and the one that made the in-memory client model
 * untenable. Every read is a page; the requested-items and milestones grids are
 * written with their parent inside one transaction.
 */

export const PROJECT_SORTABLE = [
  "code", "name", "status", "creationDate", "expectedCloseDate",
  "estimatedValueRial", "createdAt", "updatedAt",
  // «مرحله» and how long it has been there. Sorting by the stage sorts
  // alphabetically, which is not the chain's order — the screen orders by the
  // date instead, which is what «کدام پروژه‌ها گیر کرده‌اند» actually asks.
  "stage", "stageChangedAt",
] as const;

export const PROJECT_FILTERABLE = [
  "status", "customerId", "ownerUserId", "marketingChannel", "leadQuality",
  "stage",
] as const;

/**
 * «هنوز برایشان پیش‌فاکتور صادر نشده» — the two shapes of "not quoted yet".
 *
 * Reported as one filter, and it is two questions the sales desk really does
 * ask separately: a job nobody has written a quotation for at all, and a job
 * carrying a quotation that has not gone to the customer. The second contains
 * the first — a project with no document has none that was sent — and they are
 * labelled on the screen so that is plain.
 *
 * **It is not a second spelling of the stage.** `deriveProjectStage` answers
 * «the least-advanced open thing», so a job with no quotation but with an
 * unanswered supplier inquiry reads «در انتظار پاسخ تأمین‌کننده» rather than
 * «جدید» — which is exactly the job this filter is for. Asking the stage for
 * «تهیه پیش‌فاکتور» would miss it, silently.
 */
export const PROJECT_QUOTATION_FILTERS = ["none", "unsent"] as const;
export type ProjectQuotationFilter = typeof PROJECT_QUOTATION_FILTERS[number];

/**
 * The clause, or null for anything that is not one of the two values — an
 * unrecognised parameter must widen nothing rather than narrow the grid to a
 * shape nobody asked for.
 *
 * «unsent» is written as **equality on «ارسال شده»** rather than as «every
 * document is a draft», and the direction is the decision: a status this build
 * does not know would read as «not sent» and leave the project in the list,
 * which puts a job in front of somebody. The other spelling would read it as
 * sent and hide the job, which is the failure that matters. Same rule as
 * `countsTowardBalance` and `laneWhere`.
 *
 * Neither clause filters `proformas.status` against null — the column is NOT
 * NULL and Prisma rejects that outright.
 *
 * **Every kind of document counts here, technical offers included**, and that is
 * a different question from the sales figures next door. This one asks «has
 * anything been written for this job, and has it gone out» — so a specification
 * the customer is reading right now is plainly an answer to it. Excluding those
 * (as this briefly did, on the reasoning that a specification quotes no prices
 * and so leaves the job still to be quoted) put a job with a technical offer
 * under «بدون هیچ پیش‌فاکتوری», while the count chip on the same row — which is
 * `_count.proformas`, every document — said it had one. Two readings of «does
 * this project have a quotation», disagreeing on one screen, which is how it was
 * reported. The label is what settles it: «بدون هیچ پیش‌فاکتوری» means no
 * document, and a technical offer is a document.
 *
 * The money question is a separate one and keeps its own clause: `notTechnical`
 * still narrows the dashboard's conversion figures and `deriveProjectStatus`,
 * because a specification is not an offer anybody can accept. Two questions,
 * two clauses, and neither borrowed for the other.
 */
export function quotationWhere(value: unknown): Record<string, unknown> | null {
  if (value === "none") return { proformas: { none: {} } };
  if (value === "unsent") {
    return { proformas: { none: { status: PROFORMA_SENT_STATUS } } };
  }
  return null;
}

/**
 * «پروژه‌هایی که حداقل یک دسته‌بندی باز دارند» — work still in hand somewhere
 * on the job.
 *
 * Open is **not closed**, written as an exclusion on «اتمام کار» rather than
 * as equality on «جاری»: a status this build does not know counts as open and
 * keeps the project in the list, which puts a job in front of somebody rather
 * than hiding it — `laneWhere`'s rule. The column is NOT NULL with a default,
 * so a plain `not` has no null branch to remember.
 *
 * Null for anything but the one value, so an unrecognised parameter widens
 * nothing.
 */
export function openCategoryWhere(value: unknown): Record<string, unknown> | null {
  if (value === "open") return { categoryGroups: { some: { status: { not: GROUP_CLOSED } } } };
  return null;
}

const SEARCH_FIELDS = [
  "code", "name", "description", "customerInquiryNumber", "referrerName",
] as const;

/** Business dates on a project, each stored as a DATE + Jalali string pair. */
export const PROJECT_DATE_FIELDS = [
  "creationDate", "opportunityDate", "expectedCloseDate",
  "winningDate", "agreedDeliveryDate", "closingDate",
] as const;

/**
 * Restricts a query to what `user` may see. Same rule as customers: the module
 * permission grants the whole module, otherwise only owned records — expressed
 * as a clause so pagination totals cannot leak records outside the scope.
 */
export function visibilityClause(user: AuthUser): Record<string, unknown> | undefined {
  if (hasPermission(user, "projects")) return undefined;
  return { ownerUserId: user.id };
}

/** Exported so the visibility rules can be asserted without a database. */
export function buildProjectWhere(
  q: ListQuery,
  user: AuthUser,
  extra: {
    dateFrom?: unknown; dateTo?: unknown; customField?: unknown; quotation?: unknown;
    openCategory?: unknown;
  } = {},
): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];

  const visibility = visibilityClause(user);
  if (visibility) and.push(visibility);

  if (q.search) {
    // The grid's search box also matches a customer's name and an equipment tag
    // number, neither of which is a column on the project.
    const own = searchClause(q.search, SEARCH_FIELDS);
    const byCustomer = searchClause(q.search, ["companyName"]);
    const byItem = searchClause(q.search, ["tagNumber", "name", "equipmentType"]);

    const alternatives: Record<string, unknown>[] = [];
    if (own) alternatives.push(...own.OR);
    if (byCustomer) alternatives.push({ customer: byCustomer });
    if (byItem) alternatives.push({ items: { some: byItem } });
    if (alternatives.length > 0) and.push({ OR: alternatives });
  }

  for (const [field, value] of Object.entries(q.filters)) {
    and.push({ [field]: value });
  }

  // Custom fields live in the customValues JSON column; same rules and the same
  // caveats as customers — see customFieldClause there.
  const specs = Array.isArray(extra.customField) ? extra.customField : [extra.customField];
  for (const entry of specs) {
    if (typeof entry !== "string") continue;
    for (const spec of entry.split("|")) {
      const clause = customFieldClause(spec);
      if (clause) and.push(clause);
    }
  }

  // «هنوز پیش‌فاکتور صادر نشده», on the server like every other filter here:
  // dropping the quoted rows out of the page in hand would answer for fifty
  // projects and print the unfiltered total beside them.
  const quotation = quotationWhere(extra.quotation);
  if (quotation) and.push(quotation);

  // At least one activity category still open — on the server for the same
  // reason as the one above.
  const openCategory = openCategoryWhere(extra.openCategory);
  if (openCategory) and.push(openCategory);

  // Date range comes from Shamsi inputs but filters the real DATE column, so a
  // range works correctly across month and year boundaries.
  const range = jalaliRangeFilter(extra.dateFrom, extra.dateTo);
  if (range) and.push({ creationDate: range });

  return and.length === 0 ? {} : { AND: and };
}

/** List columns. The grids need the customer's name, so it is joined, not stored. */
const LIST_SELECT = {
  id: true,
  code: true,
  name: true,
  status: true,
  // Where the work has got to, beside how the sale went. Derived; see
  // `syncProjectStage`.
  stage: true,
  stageChangedAtJalali: true,
  manualStage: true,
  manualStageLocked: true,
  customerId: true,
  creationDate: true,
  creationDateJalali: true,
  expectedCloseDate: true,
  expectedCloseDateJalali: true,
  winningDateJalali: true,
  opportunityDateJalali: true,
  agreedDeliveryDateJalali: true,
  estimatedValueRial: true,
  probabilityPercent: true,
  marketingChannel: true,
  leadQuality: true,
  salesExpert: true,
  messagingContactId: true,
  messagingChannel: true,
  suppressAutoMessages: true,
  ownerUserId: true,
  createdAt: true,
  // Printed on the grid row or in the Excel export, and none of it used to
  // arrive: the reason a lost project was lost, the customer's own inquiry
  // number, who referred it, how they were reached, the three named contacts,
  // the closing date, and the custom-field column.
  lossReason: true,
  closingDateJalali: true,
  communicationMethod: true,
  customerInquiryNumber: true,
  referrerName: true,
  referrerCustomerId: true,
  endUser: true,
  financialContact: true,
  technicalContact: true,
  customValues: true,
  customer: { select: { id: true, companyName: true } },
  owner: { select: { id: true, fullName: true } },
  // `categoryGroups` is a filtered relation count: how many activity categories
  // are currently in progress on the project, which the grid shows as a pulse on
  // the row. The browser used to derive it by holding every category group.
  _count: {
    select: {
      items: true,
      proformas: true,
      categoryGroups: { where: { status: "جاری" } },
    },
  },
} satisfies Prisma.ProjectSelect;

export async function listProjects(
  q: ListQuery,
  user: AuthUser,
  extra: {
    dateFrom?: unknown; dateTo?: unknown; withSummary?: boolean;
    customField?: unknown; quotation?: unknown; openCategory?: unknown;
  } = {},
): Promise<ListResult<Record<string, unknown>>> {
  const db = getDb();
  const where = buildProjectWhere(q, user, extra);
  const orderBy = q.sort ? { [q.sort]: q.order } : { createdAt: "desc" as const };

  const [rows, total] = await Promise.all([
    db.project.findMany({ where, orderBy, select: LIST_SELECT, ...paginationArgs(q) }),
    db.project.count({ where }),
  ]);

  // The grid's derived columns — pipeline value, prepayment date, agreed versus
  // actual delivery. Computed for the whole page in three queries; the client
  // used to derive them by scanning four whole collections once per row.
  if (extra.withSummary !== false && rows.length > 0) {
    const summaries = await summarizeProjects(rows.map((r) => ({
      id: r.id,
      creationDateJalali: r.creationDateJalali,
      winningDateJalali: r.winningDateJalali,
      opportunityDateJalali: r.opportunityDateJalali,
      agreedDeliveryDateJalali: r.agreedDeliveryDateJalali,
    })));
    const withSummary = rows.map((row) => ({ ...row, summary: summaries.get(row.id) ?? null }));
    return buildResult(withSummary as unknown as Record<string, unknown>[], total, q);
  }

  return buildResult(rows as unknown as Record<string, unknown>[], total, q);
}

/**
 * Full record with its children and its derived figures, for the detail view.
 * Null when the caller may not see it.
 */
export async function getProject(id: string, user: AuthUser) {
  const project = await getProjectRecord(id, user);
  if (!project) return null;
  const [summary, pricedProformaCount] = await Promise.all([
    summarizeProject(id),
    // Who owns the loss reason: the priced quotations' lines, or — with only
    // technical proposals or none — the box on the project form.
    getDb().proforma.count({ where: { projectId: id, ...notTechnical() } }),
  ]);
  return { ...project, summary, pricedProformaCount };
}

/** The stored record alone, without the derived figures. */
async function getProjectRecord(id: string, user: AuthUser) {
  const db = getDb();
  const visibility = visibilityClause(user);

  return db.project.findFirst({
    where: visibility ? { AND: [{ id }, visibility] } : { id },
    include: {
      // The same three counts the grid row carries, so the detail is not a
      // narrower shape wearing the row's type. `proformas` is the one this
      // screen reads: it decides who owns the project's loss reason — the
      // proforma lines, or the box on the form.
      _count: {
        select: { items: true, proformas: true, categoryGroups: { where: { status: "جاری" } } },
      },
      customer: { select: { id: true, companyName: true, customerType: true } },
      owner: { select: { id: true, fullName: true } },
      // Named on the form's campaign picker even when the campaign is outside
      // the picker's recent list.
      adCampaign: { select: { id: true, code: true, topic: true } },
      // The two key people are individuals, whose name lives in first/last —
      // selecting only `companyName` gave the panel a blank to render.
      endUserCustomer: { select: { id: true, companyName: true, firstName: true, lastName: true } },
      financialContactCustomer: { select: { id: true, companyName: true, firstName: true, lastName: true } },
      technicalContactCustomer: { select: { id: true, companyName: true, firstName: true, lastName: true } },
      items: { orderBy: { lineNo: "asc" } },
      milestones: { orderBy: { lineNo: "asc" } },
      categoryGroups: {
        orderBy: { createdAt: "asc" },
        include: {
          activities: {
            orderBy: { createdAt: "desc" },
            include: {
              // A message may name several colleagues, and each is its own request.
              referrals: {
                orderBy: { createdAt: "asc" },
                include: { messages: { orderBy: { createdAt: "asc" } } },
              },
              replyTo: { select: { id: true, text: true, authorName: true, createdAt: true } },
            },
          },
        },
      },
    },
  });
}

/**
 * Aggregate figures for the dashboard, computed in SQL.
 *
 * The client used to derive these by looping every project it had loaded, which
 * is both a full table read and wrong as soon as pagination hides rows.
 */
/**
 * Every visible project's id and status, and nothing else.
 *
 * Deliberately unpaginated, and deliberately not reusing `listProjects`: the
 * caller watches for a project becoming won, so it has to see all of them at
 * once — a page would make the prompt depend on which page happened to be
 * loaded. Two short columns per project keeps that affordable where a page of
 * full rows would not be.
 *
 * Visibility is applied in the query, so a restricted user is not told that
 * projects they cannot see exist.
 */
export async function listProjectStatuses(
  user: AuthUser,
): Promise<{ id: string; status: string }[]> {
  const visibility = visibilityClause(user);
  return getDb().project.findMany({
    where: visibility ?? {},
    select: { id: true, status: true },
  });
}

export async function projectSummary(user: AuthUser) {
  const db = getDb();
  const visibility = visibilityClause(user);
  const where = visibility ?? {};

  const [byStatus, totals] = await Promise.all([
    db.project.groupBy({ by: ["status"], where, _count: { _all: true }, _sum: { estimatedValueRial: true } }),
    db.project.aggregate({ where, _count: { _all: true }, _sum: { estimatedValueRial: true } }),
  ]);

  return {
    total: totals._count._all,
    totalEstimatedValueRial: totals._sum.estimatedValueRial?.toString() ?? "0",
    byStatus: byStatus.map((s) => ({
      status: s.status,
      count: s._count._all,
      estimatedValueRial: s._sum.estimatedValueRial?.toString() ?? "0",
    })),
  };
}

/* ------------------------------ current stage ------------------------------ */

/**
 * Re-derives «مرحله‌ی جاری» from everything the project has.
 *
 * Called **inside** the writing transaction, like `syncProjectStatus`, so the
 * stage can never be seen disagreeing with the records it came from. One read
 * of four narrow projections — the rule needs a status per record and nothing
 * else, so this stays cheap enough to run on every write that could move it.
 *
 * It writes only when the stage actually changes, which is what makes
 * `stageChangedAt` mean «since when has it been here» rather than «when was
 * this project last saved».
 */
/**
 * Whether a write is the one that *sets* the manual stage.
 *
 * The form posts the whole record, so it names the key on every save — which
 * is the right answer rather than a shortcut: re-saving a project is not the
 * records moving, and «the first recalculation after it» has always meant a
 * purchase order, an inquiry, a packing list or an after-sales job moving on.
 * Those paths still consume an unlocked override exactly as before.
 */
function namesManualStage(input: { manualStage?: string | null }): boolean {
  return "manualStage" in input;
}

export async function syncProjectStage(
  tx: Prisma.TransactionClient,
  projectId: string | null | undefined,
  todayJalali: string,
  /**
   * Who caused the move, for the workflow rules it fires.
   *
   * Optional because the automatic sweeps and the backfill have nobody acting;
   * `processWorkflowRules` already takes an absent user.
   */
  user?: AuthUser,
  /**
   * Whether this call is a *recalculation*, which is what uses an unlocked
   * override up.
   *
   * `true` for every record that moves — a purchase order, an inquiry, a
   * packing list, an after-sales job — because that is «the records disagree
   * with what you pinned, so the pin goes». It is **false for the write that
   * sets the override itself**, and that was the bug: the project save called
   * this at the end, `resolveStage` saw an unlocked manual stage while
   * recalculating and answered «clear it», so choosing a stage by hand stored
   * nothing and the column snapped straight back to the derived value. There
   * was no way to reach an unlocked override at all — it was consumed by its
   * own save, every time, on create and on edit alike.
   */
  opts?: { recalculating?: boolean },
): Promise<void> {
  if (!projectId) return;

  const project = await tx.project.findUnique({
    where: { id: projectId },
    select: {
      status: true, stage: true, manualStage: true, manualStageLocked: true,
    },
  });
  if (!project) return;

  const [proformas, inquiries, orders, deliveries, afterSales] = await Promise.all([
    /*
     * Every document, and the kind comes with it.
     *
     * The rule below checks a **sent** one first, deliberately: once something
     * has gone out, what the job is waiting on is the customer. That is as true
     * of a technical offer as of a priced one — it is sitting on the customer's
     * desk either way, which is exactly what the stage column is for — and
     * dropping those rows here meant a project with a specification three weeks
     * out with the customer reported «جدید», indistinguishable from one nobody
     * had touched. `deriveProjectStage` reads the type, so the two sent states
     * are named apart rather than folded together.
     */
    tx.proforma.findMany({
      where: { projectId },
      select: {
        proformaType: true, status: true, isCancelled: true,
        // An approved technical proposal moves the job on to the priced
        // quotation — see `deriveProjectStage`.
        technicalApprovedDate: true,
      },
    }),
    /*
     * Enough of each inquiry for `inquiryWorkflowStatus` and nothing more.
     *
     * The item prices are what tell an answered inquiry from an unanswered
     * one, so they have to be read — but only the two price columns, because
     * a job with eight inquiries of twenty lines each is read on every write
     * that touches the project.
     */
    tx.supplierInquiry.findMany({
      where: { projectId },
      select: {
        isWinner: true, offerConfirmed: true,
        items: { select: { priceForeign: true, priceRial: true } },
      },
    }),
    tx.purchaseOrder.findMany({ where: { projectId }, select: { status: true } }),
    tx.packagingDelivery.findMany({
      where: { projectId },
      select: { actualDeliveryDate: true },
    }),
    tx.afterSalesService.findMany({ where: { projectId }, select: { status: true } }),
  ]);

  const derived = deriveProjectStage({
    projectStatus: project.status,
    proformas,
    /*
     * The sales outcome, read from the column `syncProjectStatus` has already
     * written in this same transaction — not derived a second time here. Two
     * readings of «did we win» is exactly how two columns come to disagree.
     */
    isWon: isWonStatus(project.status),
    isLost: project.status === "باخته",
    isCancelled: project.status === "لغو شده",
    // Through the module's own rule, never a second reading of it here.
    supplierInquiries: inquiries.map((i) => ({ status: inquiryWorkflowStatus(i) })),
    purchaseOrders: orders,
    deliveries: deliveries.map((d) => ({ delivered: !!d.actualDeliveryDate })),
    /*
     * Closed is «تکمیل شده» as well as «تحویل داده شده» — the module's own
     * rule, not a second reading of it. Comparing against delivery alone kept a
     * service finished on site holding the project in «خدمات پس از فروش».
     */
    afterSales: afterSales.map((s) => ({ open: afterSalesIsOpen(s.status) })),
  });

  const resolved = resolveStage(derived, project, opts?.recalculating !== false);

  const data: Record<string, unknown> = {};
  if (resolved.stage !== project.stage) {
    data.stage = resolved.stage;
    // Only on a real move, so the date answers «since when», not «last saved».
    data.stageChangedAt = new Date();
    data.stageChangedAtJalali = normalizeJalali(todayJalali);
  }
  /*
   * An unlocked override is used up by the first recalculation after it: it
   * was «show this now», not «pin this». Leaving it would print a stage the
   * records beside it no longer agree with.
   */
  if (resolved.clearManual) data.manualStage = null;

  if (Object.keys(data).length > 0) {
    await tx.project.update({ where: { id: projectId }, data });
  }

  /*
   * And tell the workflow engine, after this transaction commits.
   *
   * Queued rather than fired here: a rule creates tasks and sends messages,
   * reads rows this transaction has not released, and anything it throws would
   * roll back a save that was otherwise fine. The drain re-reads the project
   * and drops the event if the stage is not what it queued, so a rollback after
   * this point fires nothing. See `projectStageEvents.ts`.
   */
  if (data.stage) {
    scheduleProjectStageTrigger(projectId, project.stage, String(data.stage), user);
  }
}

/* --------------------------------- writes --------------------------------- */

export interface ProjectItemInput {
  productId?: string | null;
  variantId?: string | null;
  name?: string;
  quantity?: unknown;
  supplyMethod?: string | null;
  category?: string | null;
  equipmentType?: string | null;
  size?: string | null;
  requestKey?: string | null;
  requirement?: unknown;
  tagNumber?: string | null;
}

export interface ProjectMilestoneInput {
  /** The row's own id, when it is an existing one — see `syncMilestones`. */
  id?: string | null;
  name?: string;
  isCompleted?: boolean;
  completedAt?: string | null;
  dueDate?: string | null;
  notes?: string | null;
  triggerType?: string | null;
  triggerCategoryName?: string | null;
}

/** Scalar columns a client may set, before date expansion. */
export interface ProjectScalarInput {
  code?: string;
  name?: string;
  customerId?: string;
  status?: string;
  lossReason?: string | null;
  description?: string | null;
  estimatedValueRial?: unknown;
  probabilityPercent?: unknown;
  marketingChannel?: string | null;
  /** The advertising campaign it came from; null clears the link. */
  adCampaignId?: string | null;
  leadQuality?: string | null;
  referrerName?: string | null;
  /** The contact who brought the job, from the customers list. */
  referrerCustomerId?: string | null;
  /** This project's own commission terms; null = the referrer's. */
  commissionBasis?: string | null;
  commissionRate?: unknown;
  communicationMethod?: string | null;
  customerInquiryNumber?: string | null;
  salesExpert?: string | null;
  /** Who to write to about this job, and how — see the messaging module. */
  messagingContactId?: string | null;
  messagingChannel?: string | null;
  suppressAutoMessages?: boolean;
  financialContact?: string | null;
  technicalContact?: string | null;
  endUser?: string | null;
  ownerUserId?: string | null;
  endUserCustomerId?: string | null;
  financialContactId?: string | null;
  technicalContactId?: string | null;
  attachments?: unknown;
  manualDocuments?: unknown;
  milestoneRules?: unknown;
  customValues?: unknown;
}

export interface ProjectInput extends ProjectScalarInput, ProjectOutcomeNotes {
  /** Shamsi strings; expanded into DATE + Jalali column pairs. */
  creationDate?: string | null;
  opportunityDate?: string | null;
  expectedCloseDate?: string | null;
  winningDate?: string | null;
  agreedDeliveryDate?: string | null;
  closingDate?: string | null;
  intakeHistory?: unknown;
  items?: ProjectItemInput[];
  milestones?: ProjectMilestoneInput[];
  /**
   * A stage a person set by hand, and whether it is pinned.
   *
   * `stage` itself is not here on purpose: it is derived, and a client that
   * could set it could tell the grid a project is somewhere its own records say
   * it is not. See `resolveStage`.
   */
  manualStage?: string | null;
  manualStageLocked?: boolean;
}

/** Maps the scalar half of an input to Prisma column values. */
function scalarData(input: ProjectInput): Record<string, unknown> {
  const out: Record<string, unknown> = { ...projectOutcomeNotesData(input) };
  const set = (key: string, value: unknown) => {
    if (value !== undefined) out[key] = value;
  };

  if ("code" in input) set("code", toNullableString(input.code, 60));
  if ("name" in input) set("name", toNullableString(input.name, 400));
  if ("customerId" in input) set("customerId", input.customerId);
  if ("status" in input) set("status", toNullableString(input.status, 50));
  if ("lossReason" in input) set("lossReason", toNullableString(input.lossReason, 300));
  if ("description" in input) set("description", toNullableString(input.description));
  if ("estimatedValueRial" in input) {
    set("estimatedValueRial", input.estimatedValueRial == null || input.estimatedValueRial === ""
      ? null : toNumber(input.estimatedValueRial));
  }
  if ("probabilityPercent" in input) {
    set("probabilityPercent", input.probabilityPercent == null || input.probabilityPercent === ""
      ? null : Math.round(toNumber(input.probabilityPercent)));
  }
  if ("marketingChannel" in input) set("marketingChannel", toNullableString(input.marketingChannel, 150));
  if ("adCampaignId" in input) set("adCampaignId", toNullableString(input.adCampaignId, 36));
  if ("leadQuality" in input) set("leadQuality", toNullableString(input.leadQuality, 100));
  if ("referrerName" in input) set("referrerName", toNullableString(input.referrerName, 200));
  if ("referrerCustomerId" in input) set("referrerCustomerId", toNullableString(input.referrerCustomerId, 36));
  if ("commissionBasis" in input) {
    const basis = isCommissionBasis(input.commissionBasis) ? input.commissionBasis : null;
    set("commissionBasis", basis);
    // A rate without a basis would be a number nothing reads.
    const rate = Number(input.commissionRate);
    set("commissionRate", basis && input.commissionRate !== null && input.commissionRate !== "" && Number.isFinite(rate) && rate >= 0 ? rate : null);
  }
  if ("communicationMethod" in input) set("communicationMethod", toNullableString(input.communicationMethod, 100));
  if ("customerInquiryNumber" in input) set("customerInquiryNumber", toNullableString(input.customerInquiryNumber, 100));
  if ("salesExpert" in input) set("salesExpert", toNullableString(input.salesExpert, 200));
  if ("messagingContactId" in input) set("messagingContactId", toNullableString(input.messagingContactId, 36));
  if ("messagingChannel" in input) set("messagingChannel", toNullableString(input.messagingChannel, 20));
  if ("suppressAutoMessages" in input) set("suppressAutoMessages", !!input.suppressAutoMessages);
  if ("manualStage" in input) set("manualStage", toNullableString(input.manualStage, 60));
  if ("manualStageLocked" in input) set("manualStageLocked", !!input.manualStageLocked);
  if ("financialContact" in input) set("financialContact", toNullableString(input.financialContact, 200));
  if ("technicalContact" in input) set("technicalContact", toNullableString(input.technicalContact, 200));
  if ("endUser" in input) set("endUser", toNullableString(input.endUser, 200));
  if ("ownerUserId" in input) set("ownerUserId", toNullableString(input.ownerUserId, 36));
  if ("endUserCustomerId" in input) set("endUserCustomerId", toNullableString(input.endUserCustomerId, 36));
  if ("financialContactId" in input) set("financialContactId", toNullableString(input.financialContactId, 36));
  if ("technicalContactId" in input) set("technicalContactId", toNullableString(input.technicalContactId, 36));
  if ("attachments" in input) set("attachments", toJsonColumn(input.attachments));
  if ("manualDocuments" in input) set("manualDocuments", toJsonColumn(input.manualDocuments));
  if ("milestoneRules" in input) set("milestoneRules", toJsonColumn(input.milestoneRules));
  if ("customValues" in input) set("customValues", toJsonColumn(input.customValues));

  return { ...out, ...expandDateFields(input as Record<string, unknown>, PROJECT_DATE_FIELDS) };
}

/**
 * What the project form puts in `productId` for a line that describes a
 * requirement rather than a stock item. The column stores NULL for these; the
 * client adapter maps NULL back to this word.
 */
const GENERIC_PRODUCT = "generic";

/** Drops the blank trailing row these grids always carry. */
function mapItem(row: ProjectItemInput): Record<string, unknown> | null {
  const name = toNullableString(row?.name, 400);
  if (!name) return null;
  const productId = toNullableString(row.productId, 36);
  return {
    // "generic" is the form's word for "a requirement, not a catalogue item".
    // `productId` is a real foreign key, so the sentinel has to become NULL —
    // sent through as-is it failed the constraint and the whole save was
    // refused, with a message about the record being referenced elsewhere.
    productId: productId === GENERIC_PRODUCT ? null : productId,
    variantId: toNullableString(row.variantId, 36),
    name,
    quantity: toNumber(row.quantity, 1),
    supplyMethod: toNullableString(row.supplyMethod, 20),
    category: toNullableString(row.category, 30),
    equipmentType: toNullableString(row.equipmentType, 200),
    size: toNullableString(row.size, 100),
    requestKey: isAdvisorRowKey(row.requestKey) ? row.requestKey : randomUUID(),
    requirement: toJsonColumn(lineEvidence(row.requirement)),
    tagNumber: normalizeTagNumbers(row.tagNumber),
  };
}

function mapMilestone(row: ProjectMilestoneInput): Record<string, unknown> | null {
  const name = toNullableString(row?.name, 300);
  if (!name) return null;
  return {
    name,
    isCompleted: !!row.isCompleted,
    notes: toNullableString(row.notes),
    triggerType: toNullableString(row.triggerType, 30),
    triggerCategoryName: toNullableString(row.triggerCategoryName, 200),
    ...expandDateFields(row as Record<string, unknown>, ["completedAt", "dueDate"]),
  };
}

/**
 * Writes the milestones grid, keeping each row's id.
 *
 * **Not `syncChildren`**, and this is the same rule that keeps product variants
 * out of it: a milestone is *referenced*. The project's automation rules are
 * stored as JSON naming a `triggerMilestoneId`, so delete-and-reinsert handed
 * every milestone a new uuid on every project save and silently detached every
 * rule from its trigger. The panel showed it as «رویداد: اتمام حذف‌شده», and
 * nothing would ever have fired for it again.
 *
 * Rows are matched by id, then — for a row the client invented an id for, which
 * the add form does — by name among the rows not already claimed. Anything left
 * over was removed in the form and is deleted. `lineNo` still records the
 * user's order.
 *
 * Returns the milestones that went from open to completed in this write, which
 * is what the automation runs on.
 */
async function syncMilestones(
  tx: Prisma.TransactionClient,
  projectId: string,
  rows: ProjectMilestoneInput[],
): Promise<{ id: string; name: string }[]> {
  const existing = await tx.projectMilestone.findMany({
    where: { projectId },
    select: { id: true, name: true, isCompleted: true },
  });
  const byId = new Map(existing.map((m) => [m.id, m]));
  const byName = new Map<string, typeof existing[number]>();
  for (const m of existing) if (!byName.has(m.name)) byName.set(m.name, m);

  const seen = new Set<string>();
  const newlyCompleted: { id: string; name: string }[] = [];
  let lineNo = 0;

  for (const row of rows ?? []) {
    const data = mapMilestone(row);
    if (!data) continue; // a blank trailing line
    lineNo++;

    const id = toNullableString(row.id, 36);
    let match = id ? byId.get(id) : undefined;
    if (match && seen.has(match.id)) match = undefined;
    if (!match) {
      const named = byName.get(String(data.name));
      if (named && !seen.has(named.id)) match = named;
    }

    if (match) {
      seen.add(match.id);
      await tx.projectMilestone.update({ where: { id: match.id }, data: { ...data, lineNo } });
      if (!match.isCompleted && data.isCompleted) {
        newlyCompleted.push({ id: match.id, name: String(data.name) });
      }
    } else {
      const fresh = await tx.projectMilestone.create({
        data: { projectId, ...data, lineNo } as Prisma.ProjectMilestoneUncheckedCreateInput,
      });
      seen.add(fresh.id);
      // A milestone created already ticked still counts: the rules the user
      // attached to it are about the checkpoint being reached, not about which
      // save reached it.
      if (data.isCompleted) newlyCompleted.push({ id: fresh.id, name: fresh.name });
    }
  }

  const removed = existing.filter((m) => !seen.has(m.id)).map((m) => m.id);
  if (removed.length > 0) {
    await tx.projectMilestone.deleteMany({ where: { id: { in: removed } } });
  }
  return newlyCompleted;
}

async function saveIntake(tx: Prisma.TransactionClient, projectId: string, user: AuthUser, raw: unknown) {
  if (!raw || user.sessionEpoch === undefined || !hasPermission(user, "assistant")) return;
  const data = raw as { revision: number; messages: {question: string; reply: string}[] };
  if (!Array.isArray(data.messages) || !Number.isInteger(data.revision) || data.revision < 0) throw new Error("سابقهٔ درخواست معتبر نیست.");
  const messages = JSON.stringify(data.messages.map(item => ({
    question: String(item.question).slice(0, 8000), reply: String(item.reply).slice(0, 4000),
  })));
  const scope = { projectId, userId: user.id, accessEpoch: user.sessionEpoch };
  if (!data.revision) {
    await tx.projectIntakeHistory.create({ data: { ...scope, messages, revision: 1 } });
  } else {
    const saved = await tx.projectIntakeHistory.updateMany({
      where: { ...scope, revision: data.revision }, data: { messages, revision: { increment: 1 } },
    });
    if (!saved.count) throw new Error("سابقهٔ گفتگو تغییر کرده است. پروژه را دوباره باز کنید.");
  }
}

export async function createProject(input: ProjectInput, user: AuthUser, todayJalali: string) {
  const db = getDb();

  const project = await db.$transaction(async (tx) => {
    const data = scalarData(input) as Prisma.ProjectUncheckedCreateInput;

    /*
     * Where a job starts, defaulted **here** rather than in the route.
     *
     * `projects.status` is NOT NULL with no database default, so a caller that
     * does not name it fails at the insert — which is exactly what the website
     * import did, because the default sat in `POST /api/projects` and nothing
     * else knew about it. A default that only one of two writers applies is a
     * default that is not one.
     */
    if (!data.status) data.status = PROJECT_STATUS_NEW;

    // Default creationDate to today if not provided
    if (!data.creationDate) {
      const today = jalaliToDate(todayJalali) ?? new Date();
      data.creationDate = today;
      data.creationDateJalali = normalizeJalali(todayJalali);
    }

    const project = await tx.project.create({
      data: {
        ...data,
        /*
         * Since when has it been «جدید» — the clock a dwell rule counts from.
         *
         * A first status *is* a move, exactly as it is for a purchase order:
         * «جدید» is a state a job can sit in for weeks, and unstamped until
         * something moved it, it would be the one leg no rule could see.
         */
        ...(statusChangeColumns(null, data.status as string | undefined, todayJalali) ?? {}),
        // Ownership defaults to the creator so record-level rules have a subject.
        ownerUserId: input.ownerUserId ?? user.id,
      } as Prisma.ProjectUncheckedCreateInput,
    });

    await syncChildren({
      delegate: tx.projectItem, parentWhere: { projectId: project.id },
      rows: (await scrubProductRefs(tx, input.items)) ?? [], map: mapItem,
    });

    /*
      So a new project has a stage from the moment it exists, rather than a
      blank column until something happens to it — and keeping the stage the
      person chose on the form, which this used to wipe on the way in.
    */
    await syncProjectStage(tx, project.id, todayJalali, user, {
      recalculating: !namesManualStage(input),
    });
    await syncMilestones(tx, project.id, input.milestones ?? []);
    await saveIntake(tx, project.id, user, input.intakeHistory);

    return project;
  });

  // Audit log
  await logAction(
    {
      action: "CREATE",
      module: "پروژه‌ها",
      entityId: project.id,
      description: `ایجاد پروژه جدید: ${project.name || project.code || project.id}`,
      afterState: project,
    },
    user,
    todayJalali,
  );

  // Notification
  await notifyModuleResponsible(
    "projects",
    "ثبت پروژه جدید",
    `پروژه جدید ثبت شد: ${project.name || project.code || project.id}`,
    user,
    project.id,
  );

  /*
   * «بررسی درخواست», opened with the customer's request as its first message.
   *
   * After the commit and never able to fail the save: the project exists and
   * its number is taken, so a category that could not be opened must not come
   * back to the form as a failed create. The files are the project's own
   * `attachments` URLs, referenced rather than copied, so the request folder
   * lists them exactly as before. See src/utils/requestReview.ts.
   */
  await afterCommit("request review category", async () => {
    const category = findRequestReviewCategory((await loadSettings())?.activityCategories);
    if (!category) return;
    const opened = await upsertCategoryGroup({
      projectId: project.id,
      categoryId: category.id,
      categoryName: category.name,
      startDate: todayJalali,
    }, user);
    if (typeof opened === "string") return;
    const entry = requestReviewEntry(
      project.description, fromJsonColumn<unknown>(project.attachments, []));
    if (!entry) return;
    await addActivity({
      groupId: (opened.group as { id: string }).id,
      text: entry.text,
      attachments: entry.attachments,
    }, user);
  });

  // Workflow trigger
  await processWorkflowRules(
    "project_created",
    {
      projectId: project.id,
      projectName: project.name,
      projectCode: project.code,
      customerId: project.customerId,
      salesExpert: project.ownerUserId,
      status: project.status,
    },
    user,
  );

  // The full record, not the bare row: the client's `detailToProject` reads
  // `items` and `milestones` unguarded, so answering with the row threw in the
  // browser after the project had already been written.
  return getProjectRecord(project.id, user);
}

/**
 * Why an edit was refused, or null.
 *
 * `updateProject` answers `null` for "you may not touch this project", which a
 * caller turns into 403. A refusal is a different thing — the save is legal and
 * one field of it is not — so it carries its own reason and its own status.
 */
export interface ProjectWriteRefusal { refusal: string }

/**
 * A project's loss reason belongs to its proformas once it has any.
 *
 * The reason was recordable in two places and both meant the same thing, so a
 * report of why jobs are lost found two answers for one project. The lines of
 * the quotations are where the decision is actually made and where the project's
 * own status already comes from, so once a proforma exists the box on the
 * project form is no longer the authority — it is written by
 * `deriveProjectLossReason` instead, and typing over it here is refused rather
 * than silently ignored.
 *
 * Compared against what is stored, so re-saving a project that shows the derived
 * value goes through untouched: the form sends the field back on every save of
 * a lost project, and refusing that would make the record unsavable.
 */
export function lossReasonRefusal(
  input: ProjectInput,
  stored: string | null | undefined,
  /** Priced (non-technical) proformas — `notTechnical()`, never every document. */
  pricedProformaCount: number,
): string | null {
  if (!("lossReason" in input) || pricedProformaCount === 0) return null;
  const next = (input.lossReason ?? "").trim();
  if (next === (stored ?? "").trim()) return null;
  return "علت باخت این پروژه از نتیجه ردیف‌های پیش‌فاکتورهای آن گرفته می‌شود. "
    + "آن را در «ثبت نتیجه اقلام» همان پیش‌فاکتور ثبت کنید.";
}

export async function updateProject(id: string, input: ProjectInput, user: AuthUser, todayJalali: string) {
  const db = getDb();
  const visibility = visibilityClause(user);

  // Get before state for audit log
  const before = await db.project.findUnique({ where: { id } });
  if (!before) return null;

  // Priced documents only: a technical proposal has no lost line to carry the
  // reason, so a project with nothing else keeps the box on its own form.
  const pricedProformaCount = await db.proforma.count({ where: { projectId: id, ...notTechnical() } });
  const refusal = lossReasonRefusal(input, before.lossReason, pricedProformaCount);
  if (refusal) return { refusal } satisfies ProjectWriteRefusal;

  /*
   * Checkpoints ticked by this save, collected inside the transaction and acted
   * on after it commits. The tasks and notices a rule raises are separate
   * records: one that cannot be created must not roll back the tick itself.
   */
  let completedNow: { id: string; name: string }[] = [];

  const project = await db.$transaction(async (tx) => {
    // Re-check visibility inside the transaction, before anything is written.
    const existing = await tx.project.findFirst({
      where: visibility ? { AND: [{ id }, visibility] } : { id },
      select: { id: true },
    });
    if (!existing) return null;

    const scalars = scalarData(input);
    const project = await tx.project.update({
      where: { id },
      data: {
        ...scalars,
        /*
         * And the clock, if this save really moved the status.
         *
         * Through the shared rule rather than by hand: a save that does not
         * mention the status has not moved it, and the same value is not a move
         * — so correcting a typo on a lost project does not restart the three
         * days a «پس از ثبت باخت» rule counts.
         */
        ...(statusChangeColumns(
          before.status, scalars.status as string | undefined, todayJalali,
        ) ?? {}),
      } as Prisma.ProjectUncheckedUpdateInput,
    });

    // Absent means "not edited"; an empty array means "the user removed them all".
    if (input.items !== undefined) {
      await syncChildren({
        delegate: tx.projectItem, parentWhere: { projectId: id },
        rows: (await scrubProductRefs(tx, input.items)) ?? [], map: mapItem,
      });
    }
    await saveIntake(tx, id, user, input.intakeHistory);
    if (input.milestones !== undefined) {
      completedNow = await syncMilestones(tx, id, input.milestones);
    }

    /*
     * The stage, from what this save left the project as.
     *
     * A person moving «جدید» to «در حال مذاکره» by hand moves the stage too,
     * and so does setting or clearing a manual stage on the form — which is
     * why a save that *names* the override is not a recalculation of it.
     */
    await syncProjectStage(tx, id, todayJalali, user, {
      recalculating: !namesManualStage(input),
    });

    return project;
  });

  if (!project) return null;

  // Audit log
  await logAction(
    {
      action: "UPDATE",
      module: "پروژه‌ها",
      entityId: id,
      description: `ویرایش پروژه: ${project.name || project.code || id}`,
      beforeState: before,
      afterState: project,
    },
    user,
    todayJalali,
  );

  // The project's own automation: a checkpoint reached raises what the user
  // attached to it. Fires only for the ones that changed in this save.
  await runMilestoneRules(id, completedNow, user, todayJalali);

  // Workflow trigger for status change
  if (before.status !== project.status) {
    await processWorkflowRules(
      "project_status_change",
      {
        projectId: project.id,
        projectName: project.name,
        projectCode: project.code,
        customerId: project.customerId,
        oldStatus: before.status,
        newStatus: project.status,
        status: project.status,
      },
      user,
    );
  }

  return getProjectRecord(project.id, user);
}

/** Records that would block deleting a project, for the confirmation dialog. */
export async function countProjectReferences(id: string) {
  const db = getDb();
  const [proformas, purchaseOrders, transactions, inquiries, deliveries, services, meetings] =
    await Promise.all([
      db.proforma.count({ where: { projectId: id } }),
      db.purchaseOrder.count({ where: { projectId: id } }),
      db.transaction.count({ where: { projectId: id } }),
      db.supplierInquiry.count({ where: { projectId: id } }),
      db.packagingDelivery.count({ where: { projectId: id } }),
      db.afterSalesService.count({ where: { projectId: id } }),
      // A meeting is a document: its minutes are counted and named, not lost.
      db.meeting.count({ where: { topics: { some: { projectId: id } } } }),
    ]);
  const total = proformas + purchaseOrders + transactions + inquiries + deliveries + services + meetings;
  return { proformas, purchaseOrders, transactions, inquiries, deliveries, services, meetings, total };
}

/**
 * Deletes a project. Items, milestones and category groups cascade with it;
 * anything else (proformas, orders, transactions) does not, and blocks the
 * delete instead — losing a proforma because its project was removed would be
 * silent data loss.
 *
 * **A queued or sent message is not one of those, and it used to block anyway.**
 * `messages.projectId` is a NoAction foreign key that `countProjectReferences`
 * never counted, so a project somebody had written to — or, in the reported
 * case, a test project a workflow rule had queued one message for — failed at
 * `project.delete` with P2003 and came back as «این پروژه به رکوردهای دیگری
 * وابسته است», naming nothing. There is no screen for deleting one outbox row,
 * so that is a refusal nobody could act on: the person is told the project is
 * in use and given no way to find out by what.
 *
 * A message is a **notification, not a document**. The refusal exists to stop a
 * quotation or an order disappearing with its project, and an outbox row loses
 * nothing by outliving one: it keeps its recipient, its wording, its channel,
 * its status and its date, and only the pointer at a project that no longer
 * exists goes. So the messages are **detached** rather than counted or deleted,
 * inside the delete's own transaction — the column is nullable already, and
 * `projectId` being absent is exactly what «this message is about no project»
 * means everywhere else that reads it.
 */
export async function deleteProject(id: string, user: AuthUser, todayJalali: string): Promise<"ok" | "forbidden" | "in-use"> {
  const db = getDb();
  const visibility = visibilityClause(user);
  if (visibility) {
    const allowed = await db.project.findFirst({
      where: { AND: [{ id }, visibility] }, select: { id: true },
    });
    if (!allowed) return "forbidden";
  }

  const refs = await countProjectReferences(id);
  if (refs.total > 0) return "in-use";

  // Get project info for audit log before deletion
  const project = await db.project.findUnique({ where: { id } });
  if (!project) return "ok";

  await db.$transaction(async (tx) => {
    // The outbox rows survive the project; see the note above.
    await tx.message.updateMany({ where: { projectId: id }, data: { projectId: null } });
    await tx.project.delete({ where: { id } });
  });

  // Audit log
  await logAction(
    {
      action: "DELETE",
      module: "پروژه‌ها",
      entityId: id,
      description: `حذف پروژه: ${project.name || project.code || id}`,
      beforeState: project,
    },
    user,
    todayJalali,
  );

  return "ok";
}
