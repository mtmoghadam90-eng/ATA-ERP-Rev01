import { isPurchaseOrderDocumentUrl, PURCHASE_ORDER_DOCUMENT_FOLDER, parsePurchaseOrderDocuments } from "../../utils/purchaseOrderDocuments";
import { canSeeCosts, hasPermission, type AuthUser } from "../auth";
import { getDb } from "../db";
import { loadSettings } from "../settings";
import { isUploadUrl, readUploadInfo, resolveUploadPath } from "../uploadsDir";
import { SPEC_IMAGE_FOLDER, specImageUrls } from "../../utils/specImages";
import { visibilityClause as taskVisibility } from "./taskService";
import { MEETING_TASK_RELATION, meetingItemTrail, visibilityClause as meetingVisibility } from "./meetingService";

// Only a lookup hint, never an authorization result. Every lookup checks the
// live record again, including after a change of assignee or module permissions.
const refsSeen = new Map<string, string>();
const MAX_REFERENCE_HINTS = 2048;

function visitStrings(value: unknown, visit: (value: string) => void): void {
  const values = [value];
  while (values.length) {
    const entry = values.pop();
    if (typeof entry === "string") {
      visit(entry);
      // Some API inputs and SQL columns carry a serialized JSON value.
      if (/^\s*[[{"]/.test(entry)) {
        try { values.push(JSON.parse(entry)); } catch { /* ordinary text */ }
      }
    } else if (entry && typeof entry === "object") {
      for (const child of Object.values(entry)) values.push(child);
    }
  }
}

export function requestedUploadUrls(body: unknown): Set<string> {
  const urls = new Set<string>();
  visitStrings(body, (value) => {
    for (const match of value.matchAll(/\/uploads\/[A-Za-z0-9/_.-]+/g)) {
      if (isUploadUrl(match[0])) urls.add(match[0]);
    }
  });
  return urls;
}

export function referencesUpload(value: unknown, url: string): boolean {
  let found = false;
  visitStrings(value, (entry) => { if (entry.trim() === url) found = true; });
  return found;
}

function fields<const K extends string>(url: string, ...keys: K[]) {
  return {
    where: { OR: keys.map((key) => ({ [key]: { contains: url } })) },
    select: Object.fromEntries(keys.map((key) => [key, true])) as Record<K, true>,
  };
}

/** A note inherits the scope of its document; the caller-supplied discriminator alone is insufficient. */
async function noteHasVisibleParent(entityType: string, entityId: string, user: AuthUser): Promise<boolean> {
  const db = getDb();
  const where = { id: entityId };
  const select = { id: true } as const;
  switch (entityType) {
    case "project":
      return hasPermission(user, "projects") && !!await db.project.findUnique({ where, select });
    case "proforma":
      return hasPermission(user, "proformas") && !!await db.proforma.findUnique({ where, select });
    case "purchaseOrder":
      return hasPermission(user, "purchaseOrders") && !!await db.purchaseOrder.findUnique({ where, select });
    case "packagingDelivery":
      return hasPermission(user, "packagingDelivery") && !!await db.packagingDelivery.findUnique({ where, select });
    case "afterSalesService":
      return hasPermission(user, "packagingDelivery") && !!await db.afterSalesService.findUnique({ where, select });
    default:
      return false;
  }
}

async function fromNote(url: string, user: AuthUser): Promise<boolean> {
  const notes = await getDb().moduleNote.findMany({
    where: { attachments: { contains: url } },
    select: { entityType: true, entityId: true, attachments: true },
  });
  for (const note of notes) {
    if (referencesUpload(note.attachments, url) && await noteHasVisibleParent(note.entityType, note.entityId, user)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve access from the records that currently refer to the exact path. This
 * also covers uploads saved before ownership metadata existed. A draft stays
 * available to its uploader while they fill out the form.
 */
export async function accessibleUpload(url: string, user: AuthUser) {
  const filePath = resolveUploadPath(url);
  if (!filePath) return null;
  const info = await readUploadInfo(filePath);
  const access = { filePath, name: info.name };
  if (url.startsWith(`/uploads/${PURCHASE_ORDER_DOCUMENT_FOLDER}/`)) {
    if (!isPurchaseOrderDocumentUrl(url) || !hasPermission(user, "purchaseOrders") || !canSeeCosts(user)) return null;
    if (user.isSystemAdmin || info.ownerId === user.id) return access;
    const orders = await getDb().purchaseOrder.findMany(fields(url, "documents"));
    return orders.some(order => parsePurchaseOrderDocuments(order.documents).some(doc => doc.url === url)) ? access : null;
  }
  if (user.isSystemAdmin || info.ownerId === user.id) return access;

  const db = getDb();
  const has = (permission: string) => hasPermission(user, permission);
  const matches = async (rows: Promise<unknown[]>) =>
    (await rows).some((row) => referencesUpload(row, url));
  const referral = has("projects") ? {} : {
    OR: [{ assignedToUserId: user.id }, { assignedByUserId: user.id }],
  };

  const people = () => matches(db.user.findMany(fields(url, "avatarUrl", "signatureImage")));
  const notices = () => matches(db.moduleNotification.findMany({
    where: { userId: user.id, attachments: { contains: url } },
    select: { attachments: true },
  }));
  const brand = async () => {
    const settings = await loadSettings();
    const templates = settings?.proformaTemplates;
    return Array.isArray(templates) && templates.some((template) =>
      referencesUpload([template?.logoUrl, template?.companySealUrl], url));
  };
  const tasks = async () => {
    const f = fields(url, "attachments", "completionAttachments", "handoffs", "customValues");
    if (has("tasks")) {
      const task = taskVisibility(user) ?? {};
      const visible = await Promise.all([
        matches(db.task.findMany({ ...f, where: { AND: [task, f.where] } })),
        matches(db.taskWorkLog.findMany({
          where: { task, attachments: { contains: url } },
          select: { attachments: true },
        })),
      ]);
      if (visible.some(Boolean)) return true;
    }
    // The meeting's action history shows the task files to its participants.
    if (!has("meetings")) return false;
    const linked = await db.task.findMany({
      where: { ...f.where, relatedToType: MEETING_TASK_RELATION },
      select: { ...f.select, id: true, relatedToId: true },
    });
    const candidates = linked.filter((row) => row.relatedToId && referencesUpload(row, url));
    if (!candidates.length) return false;
    const visibleMeetings = await db.meeting.findMany({
      where: { ...meetingVisibility(user), id: { in: candidates.map((row) => row.relatedToId!) } },
      select: { id: true, items: { select: { id: true } } },
    });
    const taskIds = new Set(candidates.map((row) => row.id));
    for (const meeting of visibleMeetings) {
      for (const item of meeting.items) {
        const trail = await meetingItemTrail(meeting.id, item.id, user);
        if (trail?.some((row) => taskIds.has(row.id))) return true;
      }
    }
    return false;
  };
  const activities = async () => {
    if (!has("projects") && !has("tasks")) return false;
    const f = fields(url, "attachments", "attachmentUrl");
    return (await Promise.all([
      matches(db.projectActivity.findMany({
        ...f,
        where: has("projects") ? f.where : { AND: [f.where, { referrals: { some: referral } }] },
      })),
      has("tasks") && matches(db.referralMessage.findMany({ ...f, where: { ...f.where, referral } })),
    ])).some(Boolean);
  };
  const meetings = async () => {
    if (!has("meetings")) return false;
    const meeting = meetingVisibility(user) ?? {};
    const file = { attachments: { contains: url } };
    const select = { attachments: true } as const;
    return (await Promise.all([
      matches(db.meeting.findMany({ where: { ...meeting, ...file }, select })),
      matches(db.meetingTopic.findMany({ where: { meeting, ...file }, select })),
    ])).some(Boolean);
  };
  const products = async () => {
    if (!has("products")) return false;
    return matches(db.product.findMany(fields(url, "images", "documents", "customValues")));
  };
  const suppliers = async () => {
    if (!has("suppliers")) return false;
    return (await Promise.all([
      matches(db.supplier.findMany(fields(url, "documents", "customValues"))),
      matches(db.supplierInquiry.findMany(fields(url, "technicalOfferFiles", "financialOfferFiles"))),
    ])).some(Boolean);
  };
  const projects = async () => has("projects") &&
    matches(db.project.findMany(fields(url, "attachments", "manualDocuments", "customValues")));
  const proformas = async () => has("proformas") && (await Promise.all([
    matches(db.proforma.findMany(fields(url, "customValues"))),
    matches(db.proformaItem.findMany(fields(url, "selectedImage"))),
    url.startsWith(`/uploads/${SPEC_IMAGE_FOLDER}/`) && db.proformaItem.findMany({
      where: { techSpecs: { contains: url } }, select: { techSpecs: true },
    }).then((items) => items.some((item) => specImageUrls(item.techSpecs).includes(url))),
  ])).some(Boolean);
  const shipments = async () => has("packagingDelivery") && (await Promise.all([
    matches(db.packagingDelivery.findMany(fields(url, "photos", "customValues"))),
    matches(db.afterSalesService.findMany(fields(url, "customValues"))),
  ])).some(Boolean);
  const remainingModules = async () => (await Promise.all([
    has("customers") && matches(db.customer.findMany(fields(url, "customValues"))),
    has("transactions") && matches(db.transaction.findMany(fields(url, "customValues"))),
    has("purchaseOrders") && matches(db.purchaseOrder.findMany(fields(url, "customValues"))),
  ])).some(Boolean);

  const notes = () => fromNote(url, user);
  // Folders are lookup hints only. A handoff can share a file across modules.
  const sources = {
    people, brand, notices, projects, proformas, products, shipments,
    tasks, activities, meetings, suppliers, notes, remainingModules,
  };
  type Source = keyof typeof sources;
  const preferred: Record<string, Source> = {
    "user-avatars": "people", "task-files": "tasks", "referral-files": "activities",
    "meeting-files": "meetings", "product-docs": "products", "supplier-docs": "suppliers",
    "note-files": "notes", "satisfaction-letters": "projects", [SPEC_IMAGE_FOLDER]: "proformas",
  };
  const folder = url.split("/")[2];
  const seen = refsSeen.get(url) as Source | undefined;
  const hint = seen ?? (Object.hasOwn(preferred, folder) ? preferred[folder] : undefined);
  if (hint && await sources[hint]()) return access;

  // Most legacy paths are in the root folder. Run lookups in bounded groups and
  // stop as soon as a matching authorized record is found.
  const otherSources = (Object.keys(sources) as Source[]).filter((source) => source !== hint);
  for (let i = 0; i < otherSources.length; i += 4) {
    const batch = otherSources.slice(i, i + 4);
    const results = await Promise.all(batch.map((source) => sources[source]()));
    const match = batch.find((_, index) => results[index]);
    if (!match) continue;
    refsSeen.set(url, match);
    if (refsSeen.size > MAX_REFERENCE_HINTS) refsSeen.delete(refsSeen.keys().next().value!);
    return access;
  }
  return null;
}
