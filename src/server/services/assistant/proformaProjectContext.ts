import { lineEvidence } from "../../../utils/agentHandoff";
import { createHash } from "node:crypto";
import { checkKeyAccess, type AuthUser } from "../../auth";
import { fromJsonColumn } from "../../childSync";
import { getDb } from "../../db";
import { visibilityClause } from "../projectService";
import { loadAssistantUploads, type ReadableAttachment } from "./attachments";
import { parseAttachments } from "../../../utils/attachments";
import { categoryKey } from "../../../utils/productCategories";
import { findRequestReviewCategory, REQUEST_REVIEW_CATEGORY, REQUEST_REVIEW_CATEGORY_ID, REQUEST_REVIEW_FOLDER } from "../../../utils/requestReview";
import { loadSettings } from "../../settings";
import { dateToJalali } from "../../dates";
import type { Prisma } from "@prisma/client";

const initialFileLimit = 10;
const pageSize = 10;
const itemSelection = {
  id: true, requestKey: true, requirement: true, lineNo: true, name: true, quantity: true,
  category: true, equipmentType: true, size: true, tagNumber: true,
} as const;
const activityOrder = [{ createdAt: "desc" }, { id: "desc" }] as const;

function storedAttachments(raw: string | null) {
  const parsed = fromJsonColumn<unknown>(raw, []);
  return (Array.isArray(parsed) ? parsed : []).flatMap(row =>
    typeof row?.url === "string" && row.url.startsWith("/uploads/")
      ? [{ url: row.url, name: typeof row.name === "string" ? row.name.slice(0, 300) : "پیوست" }] : []);
}

function requestedItem({ quantity, name, tagNumber, requirement, id, requestKey, ...row }:
  Prisma.ProjectItemGetPayload<{ select: typeof itemSelection }>) {
  return { ...row, requestKey: requestKey ?? id, requirement: lineEvidence(requirement), name, tagNumber, quantity: String(quantity) };
}

export async function readProformaProjectContext(projectId: string, user: AuthUser) {
  if (checkKeyAccess(user, "erp_proformas", "write") || checkKeyAccess(user, "erp_projects", "read")) {
    return { error: "برای استفاده از پروندهٔ پروژه، دسترسی به پروژه و ویرایش پیش‌فاکتور لازم است." } as const;
  }
  return readProjectRequest(projectId, user, true);
}

export async function readProjectRequest(projectId: string, user: AuthUser, includeReview = false) {
  if (checkKeyAccess(user, "erp_projects", "read")) return { error: "دسترسی به پروژه لازم است." } as const;
  const visibility = visibilityClause(user);
  const db = getDb();
  const initialItemLimit = includeReview ? pageSize : 60;
  const project = await db.project.findFirst({
    where: visibility ? { AND: [{ id: projectId }, visibility] } : { id: projectId },
    select: {
      code: true, name: true, description: true, customerInquiryNumber: true, attachments: true, manualDocuments: true,
      creationDate: true, customer: { select: { companyName: true } },
      items: { take: initialItemLimit, orderBy: [{ lineNo: "asc" }, { id: "asc" }], select: itemSelection },
      _count: { select: { items: true } },
    },
  });
  if (!project) return { error: "پروندهٔ پروژه در دسترس نیست." } as const;
  const projectFiles = storedAttachments(project.attachments).map(file => ({ ...file, source: "پیوست فرم ثبت پروژه" }));
  const groups = includeReview ? await db.projectCategoryGroup.findMany({
    where: { projectId }, select: { id: true, categoryId: true, categoryName: true },
  }) : [];
  const review = groups.length ? findRequestReviewCategory((await loadSettings())?.activityCategories) : null;
  const groupIds = groups.filter(group => group.categoryId === (review?.id ?? REQUEST_REVIEW_CATEGORY_ID) ||
    categoryKey(group.categoryName) === categoryKey(REQUEST_REVIEW_CATEGORY)).map(group => group.id);
  const activityWhere = { group: { projectId }, groupId: { in: groupIds }, OR: [{ sourceType: null }, { sourceType: "project" }] };
  const activityFiles = groupIds.length ? await db.projectActivity.findMany({
    where: { ...activityWhere, AND: [{ OR: [{ attachments: { not: null } }, { attachmentUrl: { not: null } }] }] },
    select: { attachments: true, attachmentUrl: true, attachmentName: true, createdAt: true },
    orderBy: [...activityOrder],
  }) : [];
  const manual = fromJsonColumn<unknown>(project.manualDocuments, []);
  const reviewFiles = includeReview && Array.isArray(manual) ? manual.flatMap(doc => {
    if (categoryKey(doc?.folderName) !== categoryKey(REQUEST_REVIEW_FOLDER) ||
        typeof doc?.url !== "string" || !doc.url.startsWith("/uploads/")) return [];
    return [{ url: doc.url as string, name: String(doc.name ?? "مدرک درخواست").slice(0, 300), source: REQUEST_REVIEW_FOLDER }];
  }) : [];
  const fileRefs = [...projectFiles, ...reviewFiles, ...activityFiles.flatMap(row =>
    parseAttachments(row.attachments, { url: row.attachmentUrl, name: row.attachmentName })
      .filter(file => file.url.startsWith("/uploads/"))
      .map(file => ({ ...file, source: `فعالیت بررسی درخواست · ${dateToJalali(row.createdAt)}` })))];
  const seen = new Set<string>();
  const uniqueFiles = fileRefs.filter(file => {
    if (seen.has(file.url)) return false;
    seen.add(file.url);
    return true;
  });
  const uploads = await loadAssistantUploads(uniqueFiles.slice(0, initialFileLimit).map(file => file.url), user);
  const files = uploads.files.map(file => ({ ...file, name: `مدرک درخواست پروژه: ${file.name}` }));
  const checksum = createHash("sha256");
  for (const file of files) {
    checksum.update(JSON.stringify([file.name, file.buffer.length]));
    checksum.update(file.buffer);
  }
  const readActivities = async (page: number) => {
    const records = groupIds.length ? await db.projectActivity.findMany({
      where: activityWhere, orderBy: [...activityOrder], skip: (page - 1) * pageSize, take: pageSize + 1,
      select: { id: true, text: true, authorName: true, createdAt: true },
    }) : [];
    return { page, more: records.length > pageSize, rows: records.slice(0, pageSize).map(row => ({
      id: row.id, date: dateToJalali(row.createdAt), author: row.authorName,
      text: row.text.slice(0, 1800), shortened: row.text.length > 1800,
    })) };
  };
  const firstActivities = await readActivities(1);
  const listFiles = (page: number) => {
    const offset = (page - 1) * pageSize;
    return { page, total: uniqueFiles.length, files: uniqueFiles.slice(offset, offset + pageSize)
      .map(({ name, source }, index) => ({ index: offset + index + 1, name, source })) };
  };
  const description = project.description ?? "";
  const descriptionPageSize = 8000;
  const documents: ReadableAttachment[] = [
    {
      name: "درخواست ثبت‌شدهٔ پروژه",
      text: JSON.stringify({
        code: project.code, name: project.name, customer: project.customer?.companyName,
        created: dateToJalali(project.creationDate),
        inquiry: project.customerInquiryNumber,
        description: description.slice(0, descriptionPageSize), moreDescription: description.length > descriptionPageSize,
        rows: project.items.map(requestedItem),
        omittedRows: project._count.items - project.items.length,
        files: listFiles(1), filesBeyondInitialBatch: Math.max(0, uniqueFiles.length - initialFileLimit),
      }),
    },
    ...(firstActivities.rows.length ? [{ name: "فعالیت‌های بررسی درخواست", text: JSON.stringify(firstActivities) }] : []),
    ...uploads.problems.map(file => ({ ...file, name: `مدرک درخواست پروژه: ${file.name}` })),
  ];
  return {
    documents, files, fingerprint: checksum.digest("hex"),
    totalFiles: uniqueFiles.length, initialFileCount: Math.min(initialFileLimit, uniqueFiles.length),
    listFiles, readActivities,
    async readItems(page: number) {
      const rows = await db.projectItem.findMany({
        where: { projectId }, orderBy: [{ lineNo: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize, take: pageSize + 1, select: itemSelection,
      });
      return { page, more: rows.length > pageSize, rows: rows.slice(0, pageSize).map(requestedItem) };
    },
    async readActivity(id: string, page: number) {
      const row = await db.projectActivity.findFirst({ where: { ...activityWhere, id }, select: { text: true, authorName: true, createdAt: true } });
      if (!row) return { error: "فعالیت در مرحلهٔ بررسی درخواست پیدا نشد." };
      return { ...descriptionPage(row.text, page), author: row.authorName, date: dateToJalali(row.createdAt) };
    },
    readDescription: (page: number) => descriptionPage(description, page),
    async readFile(index: number) {
      const file = uniqueFiles[index - 1];
      if (!file) return { files: [], problems: [{ name: "مدرک درخواست پروژه", problem: "شمارهٔ فایل معتبر نیست." }] };
      const loaded = await loadAssistantUploads([file.url], user);
      return {
        files: loaded.files.map(attachment => ({ ...attachment, name: `مدرک درخواست پروژه: ${attachment.name}` })),
        problems: loaded.problems.map(problem => ({ ...problem, name: file.name })),
      };
    },
  } as const;
}

function descriptionPage(text: string, page: number) {
  const size = 8000;
  const start = (page - 1) * size;
  return { page, text: text.slice(start, start + size), more: text.length > start + size };
}
