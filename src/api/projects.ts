import type { ProjectItemOption } from "../utils/projectItemOptions";
import { ListResponse, api } from "./client";
import type { calculateProjectFinance } from "../utils/finance";
import type { ActivityAttachment } from "../utils/attachments";
import type { ProjectOutcomeNotes } from "../utils/projectOutcomeNotes";

/**
 * Project endpoints.
 *
 * List rows carry a `summary`: the derived figures the grid shows — pipeline
 * value, prepayment date, the agreed-versus-actual delivery schedule. Those are
 * computed server-side for the whole page, because deriving them in the browser
 * meant holding proformas, transactions and packing lists in memory and scanning
 * all three once per visible row.
 */

/**
 * One project's financial position, as `/api/projects/finance` and
 * `/api/projects/:id/finance` both return it.
 *
 * `salesAmount` and `remainingAmount` are null — not zero — when a
 * foreign-currency sale has no stored rate to value it at. A caller deciding
 * whether a project is settled must treat null as "unknown" and not as "nothing
 * left to collect".
 */
export interface ProjectFinanceRow {
  id: string;
  code: string;
  name: string;
  status: string;
  customerName: string;
  salesAmount: number | null;
  paidAmount: number;
  remainingAmount: number | null;
  settlementPercent: number;
  /** The full per-proforma, per-receipt breakdown the ledger screen drills into. */
  summary: ReturnType<typeof calculateProjectFinance>;
}

export interface DeliveryLine {
  id: string;
  productName: string;
  deliveryText: string;
  calculatedDate: string | null;
}

export interface ActualDeliveryLine {
  id: string;
  productName: string;
  actualDate: string;
  boxNumber: string | null;
}

/** A won line, with how it will be supplied — resolved server-side. */
export interface WonItem {
  id: string;
  productName: string;
  productCode: string;
  brand: string;
  quantity: string;
  supplyMethod: string;
  proformaId: string;
  proformaNumber: string;
  proformaStatus: string;
}

export interface ProjectSummary {
  wonItems: WonItem[];
  pipelineValue: string;
  pipelineCurrency: string;
  prepaymentDate: string | null;
  approvedDeliveryDate: string | null;
  actualDeliveryDate: string | null;
  agreedItems: DeliveryLine[];
  actualItems: ActualDeliveryLine[];
  singleActualDate: string | null;
  counts: { proformas: number; deliveries: number; receipts: number };
}

/** One entry in the documents tab. Paths and names only — never file contents. */
export interface ProjectDocument {
  id: string;
  name: string;
  url: string;
  size: string;
  date: string;
  type: string;
  /**
   * True for a document the app renders from a record on demand — a proforma,
   * a packing list — rather than a file that exists on disk. Those are opened
   * in their module's printable view; fetching their route saves the
   * application's HTML shell instead of a document.
   */
  generated?: boolean;
}

export interface ProjectRow {
  /** Who to write to about this job, and how — see the messaging module. */
  messagingContactId: string | null;
  messagingChannel: string | null;
  suppressAutoMessages: boolean;
  id: string;
  code: string;
  name: string;
  status: string;
  /**
   * «مرحله‌ی جاری» — where the work has got to, as opposed to how the sale
   * went. Derived and written by the server; see `src/utils/projectStage.ts`.
   */
  stage: string | null;
  /** Since when it has been at that stage. */
  stageChangedAtJalali: string | null;
  /** A stage somebody set by hand, and whether it is pinned. */
  manualStage: string | null;
  manualStageLocked: boolean;
  customerId: string;
  creationDate: string | null;
  creationDateJalali: string | null;
  expectedCloseDate: string | null;
  expectedCloseDateJalali: string | null;
  winningDateJalali: string | null;
  opportunityDateJalali: string | null;
  agreedDeliveryDateJalali: string | null;
  estimatedValueRial: string | null;
  probabilityPercent: number | null;
  marketingChannel: string | null;
  leadQuality: string | null;
  salesExpert: string | null;
  ownerUserId: string | null;
  createdAt: string;
  customer: { id: string; companyName: string } | null;
  owner: { id: string; fullName: string } | null;
  // `categoryGroups` counts only the in-progress ones (the grid's activity pulse).
  _count: { items: number; proformas: number; categoryGroups: number };
  summary: ProjectSummary | null;
  /** Printed on the row or exported; see the server's LIST_SELECT. */
  lossReason: string | null;
  closingDateJalali: string | null;
  communicationMethod: string | null;
  customerInquiryNumber: string | null;
  referrerName: string | null;
  referrerCustomerId?: string | null;
  endUser: string | null;
  financialContact: string | null;
  technicalContact: string | null;
  customValues: string | null;
}

export interface ProjectItemRow {
  id: string;
  lineNo: number;
  productId: string | null;
  variantId: string | null;
  name: string;
  quantity: string;
  supplyMethod: string | null;
  category: string | null;
  equipmentType: string | null;
  size: string | null;
  requestKey?: string | null;
  requirement?: string | null;
  tagNumber: string | null;
}

export interface ProjectMilestoneRow {
  id: string;
  lineNo: number;
  name: string;
  isCompleted: boolean;
  completedAtJalali: string | null;
  dueDateJalali: string | null;
  notes: string | null;
  triggerType: string | null;
  triggerCategoryName: string | null;
}

/** A customer joined for display: a company by its name, a person by theirs. */
export interface LinkedCustomer {
  id: string;
  companyName: string;
  firstName?: string | null;
  lastName?: string | null;
}

export interface ProjectDetail extends ProjectRow, ProjectOutcomeNotes {
  description: string | null;
  /** Non-technical proformas — what decides who owns the loss reason. */
  pricedProformaCount?: number;
  commissionBasis?: string | null;
  commissionRate?: number | null;
  adCampaignId?: string | null;
  adCampaign?: { id: string; code: string; topic: string } | null;
  endUserCustomerId: string | null;
  financialContactId: string | null;
  technicalContactId: string | null;
  attachments: string | null;
  manualDocuments: string | null;
  milestoneRules: string | null;
  endUserCustomer: LinkedCustomer | null;
  financialContactCustomer: LinkedCustomer | null;
  technicalContactCustomer: LinkedCustomer | null;
  items: ProjectItemRow[];
  milestones: ProjectMilestoneRow[];
  categoryGroups: unknown[];
}

/** What blocks deleting a project. */
export interface ProjectReferences {
  proformas: number;
  purchaseOrders: number;
  transactions: number;
  inquiries: number;
  deliveries: number;
  services: number;
  total: number;
}

export interface ProjectWriteInput extends ProjectOutcomeNotes {
  messagingContactId?: string | null;
  messagingChannel?: string | null;
  suppressAutoMessages?: boolean;
  code?: string;
  name?: string;
  customerId?: string;
  status?: string;
  /**
   * A stage set by hand. `stage` itself is not writable — it is derived, and a
   * client that could set it could tell the grid a project is somewhere its own
   * records say it is not.
   */
  manualStage?: string | null;
  manualStageLocked?: boolean;
  lossReason?: string | null;
  description?: string | null;
  estimatedValueRial?: unknown;
  probabilityPercent?: unknown;
  marketingChannel?: string | null;
  adCampaignId?: string | null;
  leadQuality?: string | null;
  referrerName?: string | null;
  referrerCustomerId?: string | null;
  commissionBasis?: string | null;
  commissionRate?: number | null;
  communicationMethod?: string | null;
  customerInquiryNumber?: string | null;
  salesExpert?: string | null;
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
  creationDate?: string | null;
  opportunityDate?: string | null;
  expectedCloseDate?: string | null;
  winningDate?: string | null;
  agreedDeliveryDate?: string | null;
  closingDate?: string | null;
  items?: Record<string, unknown>[];
  milestones?: Record<string, unknown>[];
}

/* ---------------------- category groups & activities --------------------- */

/** One reply in a referral thread, as the server stores it. */
export interface ActivityReferralMessageRow {
  id: string;
  text: string;
  responderUserId: string | null;
  responderName: string | null;
  attachmentName: string | null;
  attachmentSize: string | null;
  attachmentUrl: string | null;
  attachments?: string | null;
  createdAt: string;
}

/** The referral raised alongside an activity, addressed to one colleague. */
export interface ActivityReferralRow {
  id: string;
  activityId: string;
  status: string;
  actionRequired: string | null;
  assignedToUserId: string | null;
  assignedToName: string | null;
  assignedByUserId: string | null;
  assignedByName: string | null;
  /** «تا کی؟», and whether the assignee is the one asked to say. */
  dueDateJalali: string | null;
  dueDateByAssignee: boolean;
  createdAt: string;
  messages: ActivityReferralMessageRow[];
}

/** One activity in a category's feed. */
export interface ActivityRow {
  id: string;
  groupId: string;
  text: string;
  authorUserId: string | null;
  authorName: string | null;
  /** Written by the application rather than typed — see `canModifyActivity`. */
  isSystem?: boolean;
  /**
   * The author's account, joined for the one field the feed draws.
   *
   * Null when the account has been removed — `authorName` is kept on the row
   * for exactly that case and stays what is printed, so the picture is the only
   * thing lost rather than the attribution.
   */
  author?: { id: string; fullName: string; avatarUrl: string | null } | null;
  /** The first attachment, in the three columns that always held it. */
  attachmentName: string | null;
  attachmentSize: string | null;
  attachmentUrl: string | null;
  /** Every attachment, as stored JSON. Null on rows written before it. */
  attachments: string | null;
  /**
   * The record this entry is about — a proforma, a packing list, an inquiry.
   *
   * Written by the module that recorded the entry, so deleting that record can
   * offer to take its entries with it. Null on an entry someone typed, and on
   * everything written before the link existed.
   */
  sourceType: string | null;
  sourceId: string | null;
  createdAt: string;
  /**
   * The people this message named, one request each.
   *
   * Was a single optional referral, from when it was a checkbox on the form
   * addressed to exactly one colleague. Naming somebody in the text is the
   * referral now, and one sentence can name two people.
   */
  referrals: ActivityReferralRow[];
  /** One row per person per emoji — see `src/utils/reactions.ts`. */
  reactions?: { emoji: string; userId: string; userName: string | null }[];
  /** `reads` is a count here; the names are fetched when the eye is pressed. */
  _count?: { reads: number };
  /** The message this one answers, enough of it to quote a line. */
  replyToId: string | null;
  replyTo: {
    id: string; text: string; authorName: string | null; createdAt: string;
  } | null;
}

/** An activity category activated on a project, with its feed. */
export interface CategoryGroupRow {
  id: string;
  projectId: string;
  categoryId: string;
  categoryName: string;
  status: string;
  startDate: string | null;
  startDateJalali: string | null;
  endDate: string | null;
  endDateJalali: string | null;
  /** `["userId", …]` as stored, or null when nobody follows this category. */
  memberUserIds: string | null;
  /** Who opened it — see `canDeleteCategoryGroup`. */
  createdByUserId?: string | null;
  createdAt: string;
  activities: ActivityRow[];
}

export const projectsApi = {
  addItemOption: (kind: ProjectItemOption, value: string) =>
    api.postQuietly<{ value: string }>("/api/projects/item-options", { kind, value }),
  list: (query: Record<string, string | number | undefined>, signal?: AbortSignal) =>
    api.get<ListResponse<ProjectRow>>("/api/projects", query, signal),

  /** Ids and statuses only — what the won-project watcher needs. */
  statuses: () =>
    api.get<{ projects: { id: string; status: string }[] }>("/api/projects/statuses")
      .then((r) => r.projects),

  get: (id: string) =>
    api.get<{ project: ProjectDetail }>(`/api/projects/${id}`).then((r) => r.project),

  /**
   * One project's financial position.
   *
   * The grid's own query pages, so a caller that has just written a receipt
   * cannot look up the project it touched in the page it happens to hold.
   */
  finance: (id: string) =>
    api.get<{ finance: ProjectFinanceRow }>(`/api/projects/${id}/finance`)
      .then((r) => r.finance),

  references: (id: string) =>
    api.get<{ references: ProjectReferences }>(`/api/projects/${id}/references`)
      .then((r) => r.references),

  /** Status counts and value totals, aggregated in SQL for the dashboard. */
  summary: () =>
    api.get<{ summary: { total: number; totalEstimatedValueRial: string; byStatus: { status: string; count: number; estimatedValueRial: string }[] } }>(
      "/api/projects/summary").then((r) => r.summary),

  create: (input: ProjectWriteInput) =>
    api.post<{ project: ProjectDetail }>("/api/projects", input).then((r) => r.project),

  update: (id: string, input: ProjectWriteInput) =>
    api.put<{ project: ProjectDetail }>(`/api/projects/${id}`, input).then((r) => r.project),

  remove: (id: string) => api.delete<Record<string, never>>(`/api/projects/${id}`),

  /**
   * Every project matching a query, for export only. The server caps a page at
   * 200, so a large export is several round trips.
   */
  listAll: async (
    query: Record<string, string | number | undefined>,
    options: { limit?: number; onProgress?: (loaded: number, total: number) => void } = {},
  ): Promise<ProjectRow[]> => {
    const { limit = 20_000, onProgress } = options;
    const rows: ProjectRow[] = [];
    let page = 1;

    for (;;) {
      const batch = await api.get<ListResponse<ProjectRow>>("/api/projects", {
        ...query, page, pageSize: 200,
      });
      rows.push(...batch.rows);
      onProgress?.(rows.length, batch.total);

      if (rows.length >= Math.min(batch.total, limit)) break;
      if (batch.rows.length === 0 || page >= batch.totalPages) break;
      page++;
    }
    return rows.slice(0, limit);
  },

  /**
   * The documents tab's contents, grouped by folder.
   *
   * Separate from `get` because it touches seven tables — the project's own
   * attachments plus its proformas, inquiries, orders, packing lists,
   * transactions and services. Fetched when the tab is opened, not before.
   */
  documents: (projectId: string) =>
    api.get<{ folders: { id: string; name: string }[]; documents: Record<string, ProjectDocument[]> }>(
      `/api/projects/${projectId}/documents`).then((r) => r.documents),

  /* ------------------------ activity & referrals ------------------------ */

  categoryGroups: (projectId: string) =>
    api.get<{ groups: CategoryGroupRow[] }>(`/api/projects/${projectId}/category-groups`)
      .then((r) => r.groups),

  upsertCategoryGroup: (
    projectId: string,
    body: {
      categoryId: string; categoryName: string; status?: string;
      startDate?: string; endDate?: string;
      /** Omit to leave the membership alone; `[]` clears it. */
      memberUserIds?: string[];
    },
  ) => api.put<{ group: CategoryGroupRow }>(`/api/projects/${projectId}/category-groups`, body).then((r) => r.group),

  deleteCategoryGroup: (id: string) =>
    api.delete<Record<string, never>>(`/api/category-groups/${id}`),

  addActivity: (body: {
    groupId: string;
    text: string;
    attachments?: ActivityAttachment[];
    /** The message this one answers; the server checks it is in the same group. */
    replyToId?: string | null;
    referral?: { assignedToUserId?: string | null; assignedToName?: string | null; actionRequired?: string };
    /**
     * The deadline for every referral this message raises.
     *
     * Sent only when the message names somebody, and absent on every ordinary
     * message — the server writes nothing where no request is raised.
     */
    dueDate?: string;
    dueDateByAssignee?: boolean;
    /** Text the answered message's author on their messenger. Absent is off. */
    notifyReplyAuthor?: boolean;
  }) => api.post<{ activity: ActivityRow }>("/api/activities", body).then((r) => r.activity),

  /**
   * `attachments` absent means "not edited"; present means "this is the whole
   * list". Conflating the two would detach every file from an entry whose text
   * somebody corrected.
   */
  updateActivity: (id: string, text: string, attachments?: ActivityAttachment[]) =>
    api.put<{ activity: ActivityRow }>(
      `/api/activities/${id}`,
      attachments === undefined ? { text } : { text, attachments },
    ).then((r) => r.activity),

  deleteActivity: (id: string) => api.delete<Record<string, never>>(`/api/activities/${id}`),

  /* ------------------- reactions and read receipts ---------------------- */

  /**
   * Adds this person's reaction, or takes it away again.
   *
   * A toggle on the server against a unique index, so the client sends the
   * emoji and never a "add or remove" flag it would have to work out from a
   * copy of the state that may be a second old.
   */
  toggleActivityReaction: (id: string, emoji: string) =>
    api.post<{ reactions: { emoji: string; userId: string; userName: string | null }[] }>(
      `/api/activities/${id}/reactions`, { emoji }).then((r) => r.reactions),

  /**
   * Records that the reader has seen these messages.
   *
   * Deliberately **not** announced as a change: announcing it would make the
   * feed re-read itself, and the re-read is what posts the receipts.
   */
  markActivitiesRead: (activityIds: string[]) =>
    api.postQuietly<{ recorded: number }>("/api/activities/read", { activityIds })
      .then((r) => r.recorded),

  /** Who has seen one message. Fetched when the eye is pressed, never before. */
  activityReaders: (id: string) =>
    api.get<{ readers: { userId: string; name: string; readAt: string }[] }>(
      `/api/activities/${id}/reads`).then((r) => r.readers),
};
