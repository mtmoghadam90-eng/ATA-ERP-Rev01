import { lineEvidence } from "../../../utils/agentHandoff";
import { createHash } from "node:crypto";
import { checkKeyAccess, type AuthUser } from "../../auth";
import { fromJsonColumn } from "../../childSync";
import { getDb } from "../../db";
import { visibilityClause } from "../projectService";
import { loadAssistantUploads, type ReadableAttachment } from "./attachments";

export async function readProformaProjectContext(projectId: string, user: AuthUser) {
  if (checkKeyAccess(user, "erp_proformas", "write") || checkKeyAccess(user, "erp_projects", "read")) {
    return { error: "برای استفاده از پروندهٔ پروژه، دسترسی به پروژه و ویرایش پیش‌فاکتور لازم است." } as const;
  }
  return readProjectRequest(projectId, user);
}

export async function readProjectRequest(projectId: string, user: AuthUser) {
  if (checkKeyAccess(user, "erp_projects", "read")) return { error: "دسترسی به پروژه لازم است." } as const;
  const visibility = visibilityClause(user);
  const project = await getDb().project.findFirst({
    where: visibility ? { AND: [{ id: projectId }, visibility] } : { id: projectId },
    select: {
      code: true, description: true, customerInquiryNumber: true, attachments: true,
      items: { take: 60, orderBy: [{ lineNo: "asc" }, { id: "asc" }], select: {
        requestKey: true, requirement: true, lineNo: true, name: true, quantity: true, equipmentType: true, size: true, tagNumber: true,
      } },
      _count: { select: { items: true } },
    },
  });
  if (!project) return { error: "پروندهٔ پروژه در دسترس نیست." } as const;
  const parsed = fromJsonColumn<unknown>(project.attachments, []);
  const links = [...new Set((Array.isArray(parsed) ? parsed : []).flatMap(row =>
    typeof row?.url === "string" && row.url.startsWith("/uploads/") ? [row.url] : []))];
  // Only read files in the customer's request, not purchasing, finance or unrelated project folders.
  const uploads = await loadAssistantUploads(links.slice(0, 10), user);
  const files = uploads.files.map(file => ({ ...file, name: `مدرک درخواست پروژه: ${file.name}` }));
  const checksum = createHash("sha256");
  for (const file of files) {
    checksum.update(JSON.stringify([file.name, file.buffer.length]));
    checksum.update(file.buffer);
  }
  const documents: ReadableAttachment[] = [
    {
      name: "درخواست ثبت‌شدهٔ پروژه",
      text: JSON.stringify({
        code: project.code,
        inquiry: project.customerInquiryNumber,
        description: project.description?.slice(0, 4000),
        rows: project.items.map(({ quantity, name, tagNumber, ...row }) => ({
          ...row, requirement: lineEvidence(row.requirement), name: name.slice(0, 400), tagNumber: tagNumber?.slice(0, 160), quantity: String(quantity),
        })),
        omittedRows: project._count.items - project.items.length,
        omittedFiles: Math.max(0, links.length - 10),
      }),
      problem: (project.description?.length ?? 0) > 4000 ? "شرح پروژه کوتاه شده است." : undefined,
    },
    ...(links.length > 10 ? [{ name: "مدارک پروژه", problem: "فقط ده پیوست نخست بررسی شد. مدارک تکمیلی را در گفتگو بارگذاری کنید." }] : []),
    ...uploads.problems.map(file => ({ ...file, name: `مدرک درخواست پروژه: ${file.name}` })),
  ];
  return { documents, files, fingerprint: checksum.digest("hex") } as const;
}
