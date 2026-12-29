import { lineEvidence } from "../utils/agentHandoff";
import type { Project } from "../types";
import type { LinkedCustomer, ProjectDetail, ProjectRow, ProjectWriteInput } from "./projects";
import { assertComplete, markComplete, markPartial } from "./partial";

/**
 * Translation between the projects API and the `Project` shape the view was
 * written against — the same kind of seam as `customerAdapter`, and equally
 * temporary.
 *
 * The differences are all deliberate on the server side: the customer's name is
 * joined rather than denormalized onto the row, items are a child table rather
 * than an inline array, custom values are a JSON column, and the three contact
 * fields are real foreign keys where the client type holds bare strings.
 */

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    // One malformed record must not take out the grid.
    return fallback;
  }
}

/** A grid row, in the shape the existing table markup expects. */
export function rowToProject(row: ProjectRow): Project {
  return markPartial({
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status as Project["status"],
    // Where the work has got to. Derived server-side; read-only here.
    stage: row.stage ?? undefined,
    stageChangedAt: row.stageChangedAtJalali ?? undefined,
    manualStage: row.manualStage ?? undefined,
    manualStageLocked: row.manualStageLocked ?? false,
    customerId: row.customerId,
    // The view reads this directly; on the server it is a join, not a column.
    customerName: row.customer?.companyName ?? "",
    creationDate: row.creationDateJalali ?? "",
    opportunityDate: row.opportunityDateJalali ?? undefined,
    expectedCloseDate: row.expectedCloseDateJalali ?? undefined,
    winningDate: row.winningDateJalali ?? undefined,
    agreedDeliveryDate: row.agreedDeliveryDateJalali ?? undefined,
    estimatedValueRIYAL: row.estimatedValueRial ? Number(row.estimatedValueRial) : undefined,
    probabilityPercent: row.probabilityPercent ?? undefined,
    marketingChannel: row.marketingChannel ?? undefined,
    leadQuality: row.leadQuality ?? undefined,
    salesExpert: row.salesExpert ?? undefined,
    messagingContactId: row.messagingContactId ?? undefined,
    suppressAutoMessages: row.suppressAutoMessages === true,
    messagingChannel: (row.messagingChannel ?? undefined) as Project["messagingChannel"],
    // Printed on the row or written into the Excel export, and none of it used
    // to arrive — the row adapter stopped at the pipeline figures.
    lossReason: row.lossReason ?? undefined,
    // Which of the two loss-reason paths this project is on: with a quotation
    // out, the reason comes from its lines and the form's box is read-only.
    proformaCount: row._count?.proformas ?? 0,
    closingDate: row.closingDateJalali ?? undefined,
    communicationMethod: row.communicationMethod ?? undefined,
    customerInquiryNumber: row.customerInquiryNumber ?? undefined,
    referrerName: row.referrerName ?? undefined,
    referrerCustomerId: row.referrerCustomerId ?? undefined,
    endUser: row.endUser ?? undefined,
    financialContact: row.financialContact ?? undefined,
    technicalContact: row.technicalContact ?? undefined,
    customValues: parseJson<Record<string, unknown>>(row.customValues, {}),
    description: "",
  } as Project);
}

/** The full record, for the detail and edit views. */
/** A joined customer's name: a person by their own, a company by its. */
function linkedName(linked: LinkedCustomer | null | undefined): string | undefined {
  if (!linked) return undefined;
  const person = `${linked.firstName || ""} ${linked.lastName || ""}`.trim();
  return person || linked.companyName || undefined;
}

export function detailToProject(detail: ProjectDetail): Project {
  return markComplete({
    ...rowToProject(detail),
    description: detail.description ?? "",
    adCampaignId: detail.adCampaignId ?? undefined,
    adCampaignLabel: detail.adCampaign ? `${detail.adCampaign.code} — ${detail.adCampaign.topic}` : undefined,
    lossReason: detail.lossReason ?? undefined,
    lossNotes: detail.lossNotes,
    cancellationNotes: detail.cancellationNotes,
    pricedProformaCount: detail.pricedProformaCount,
    closingDate: detail.closingDateJalali ?? undefined,
    communicationMethod: detail.communicationMethod ?? undefined,
    customerInquiryNumber: detail.customerInquiryNumber ?? undefined,
    referrerName: detail.referrerName ?? undefined,
    referrerCustomerId: detail.referrerCustomerId ?? undefined,
    commissionBasis: detail.commissionBasis ?? undefined,
    commissionRate: detail.commissionRate ?? undefined,
    salesExpert: detail.salesExpert ?? undefined,
    messagingContactId: detail.messagingContactId ?? undefined,
    suppressAutoMessages: detail.suppressAutoMessages === true,
    messagingChannel: (detail.messagingChannel ?? undefined) as Project["messagingChannel"],
    // The view shows names; the record stores both string fields and FK ids
    /*
     * The linked customer's *current* name wins over the stored text.
     *
     * Both exist: the foreign key says who this is, and the text column is what
     * the project recorded at the time. Reading the text first showed a stale
     * name after a customer was renamed — and, for projects saved before the
     * pickers wrote the foreign key, a raw id where a name belonged.
     */
    endUser: linkedName(detail.endUserCustomer) ?? detail.endUser ?? undefined,
    financialContact: linkedName(detail.financialContactCustomer) ?? detail.financialContact ?? undefined,
    technicalContact: linkedName(detail.technicalContactCustomer) ?? detail.technicalContact ?? undefined,
    // The ids travel with the record too. Without them the edit form had
    // nothing to restore its three contact pickers from, so saving an existing
    // project cleared all three links.
    endUserCustomerId: detail.endUserCustomerId ?? undefined,
    financialContactId: detail.financialContactId ?? undefined,
    technicalContactId: detail.technicalContactId ?? undefined,
    itemsNeeded: (detail.items ?? []).map((item) => ({
      requestKey: item.requestKey ?? item.id,
      requirement: lineEvidence(item.requirement),
      // A line with no product is a generic requirement, and the forms say so
      // with this word — the column cannot hold it, because it is a foreign key.
      productId: item.productId ?? "generic",
      variantId: item.variantId ?? undefined,
      name: item.name,
      quantity: Number(item.quantity),
      supplyMethod: (item.supplyMethod ?? undefined) as never,
      category: (item.category ?? undefined) as never,
      equipmentType: item.equipmentType ?? undefined,
      size: item.size ?? undefined,
      tagNumber: item.tagNumber ?? undefined,
    })),
    milestones: (detail.milestones ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      isCompleted: m.isCompleted,
      completedAt: m.completedAtJalali ?? undefined,
      dueDate: m.dueDateJalali ?? undefined,
      notes: m.notes ?? undefined,
      triggerType: (m.triggerType ?? undefined) as never,
      triggerCategoryName: m.triggerCategoryName ?? undefined,
    })),
    attachments: parseJson(detail.attachments, [] as Project["attachments"]),
    manualDocuments: parseJson(detail.manualDocuments, [] as Project["manualDocuments"]),
    milestoneRules: parseJson(detail.milestoneRules, [] as Project["milestoneRules"]),
    customValues: parseJson(detail.customValues, {} as Record<string, unknown>),
  } as Project);
}

/**
 * A form's state, as the write endpoint wants it.
 *
 * The three contact fields are ids here. The view holds them as ids too — it
 * only ever rendered them as names — so the caller passes them through directly
 * rather than this guessing from a display string.
 */
export function projectToWriteInput(
  project: Partial<Project> & {
    endUserCustomerId?: string | null;
    financialContactId?: string | null;
    technicalContactId?: string | null;
    ownerUserId?: string | null;
  },
): ProjectWriteInput {
  assertComplete(project, "پروژه");
  return {
    code: project.code,
    name: project.name,
    customerId: project.customerId,
    status: project.status,
    // The manual half of the stage. `stage` itself is derived and is not
    // in the route's allowlist, so sending it would be dropped anyway.
    manualStage: project.manualStage ?? null,
    manualStageLocked: project.manualStageLocked,
    /*
     * Absent stays absent, and that is the whole of it. The project form sends
     * `void 0` for a project whose reason comes from its quotations («not
     * edited»), and `?? null` turned that into «clear it» — which the server
     * rightly refuses on a lost project, so no lost project with a quotation
     * could be saved at all, whatever field was being changed.
     */
    lossReason: project.lossReason === undefined ? undefined : project.lossReason,
    lossNotes: project.lossNotes,
    cancellationNotes: project.cancellationNotes,
    description: project.description ?? null,
    estimatedValueRial: project.estimatedValueRIYAL ?? null,
    probabilityPercent: project.probabilityPercent ?? null,
    marketingChannel: project.marketingChannel ?? null,
    adCampaignId: project.adCampaignId ?? null,
    leadQuality: project.leadQuality ?? null,
    referrerName: project.referrerName ?? null,
    referrerCustomerId: project.referrerCustomerId ?? null,
    // Absent is «not edited»; the server also drops them for an account
    // without «معرف‌ها و پورسانت».
    ...(project.commissionBasis !== undefined
      ? { commissionBasis: project.commissionBasis || null, commissionRate: project.commissionRate ?? null }
      : {}),
    communicationMethod: project.communicationMethod ?? null,
    customerInquiryNumber: project.customerInquiryNumber ?? null,
    salesExpert: project.salesExpert ?? null,
    messagingContactId: project.messagingContactId ?? null,
    messagingChannel: project.messagingChannel ?? null,
    /*
     * «ارسال پیام خودکار برای این پروژه غیرفعال باشد». It was missing from this
     * list, so the box on the form was never saved and every rule went on
     * writing to the customer of a project somebody had exempted. Undefined
     * (a caller that never read it) is «not edited».
     */
    suppressAutoMessages: project.suppressAutoMessages,
    financialContact: project.financialContact ?? null,
    technicalContact: project.technicalContact ?? null,
    endUser: project.endUser ?? null,
    ownerUserId: project.ownerUserId ?? null,
    endUserCustomerId: project.endUserCustomerId ?? null,
    financialContactId: project.financialContactId ?? null,
    technicalContactId: project.technicalContactId ?? null,
    // Default creationDate to opportunityDate if not set (for new projects)
    creationDate: project.creationDate ?? project.opportunityDate ?? null,
    opportunityDate: project.opportunityDate ?? null,
    expectedCloseDate: project.expectedCloseDate ?? null,
    winningDate: project.winningDate ?? null,
    agreedDeliveryDate: project.agreedDeliveryDate ?? null,
    closingDate: project.closingDate ?? null,
    attachments: project.attachments,
    manualDocuments: project.manualDocuments,
    milestoneRules: project.milestoneRules,
    customValues: project.customValues,
    items: (project.itemsNeeded ?? []).map((item) => ({
      productId: item.productId || null,
      variantId: item.variantId || null,
      name: item.name,
      quantity: item.quantity,
      supplyMethod: item.supplyMethod ?? null,
      category: item.category ?? null,
      equipmentType: item.equipmentType ?? null,
      size: item.size ?? null,
      requestKey: item.requestKey,
      requirement: item.requirement,
      tagNumber: item.tagNumber ?? null,
    })),
    milestones: (project.milestones ?? []).map((m) => ({
      /*
       * Sent back, and it matters.
       *
       * A milestone is referenced: the project's automation rules name a
       * `triggerMilestoneId`. Dropping the id here meant the server matched
       * nothing and rebuilt the row under a new uuid on every save, which
       * detached every rule from its trigger — the panel then showed
       * «رویداد: اتمام حذف‌شده» and nothing could ever fire for it again.
       */
      id: m.id ?? null,
      name: m.name,
      isCompleted: m.isCompleted,
      completedAt: m.completedAt ?? null,
      dueDate: m.dueDate ?? null,
      notes: m.notes ?? null,
      triggerType: m.triggerType ?? null,
      triggerCategoryName: m.triggerCategoryName ?? null,
    })),
  };
}
