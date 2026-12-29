import { Prisma } from "@prisma/client";
import type { AuthUser } from "../auth";
import { getDb } from "../db";
import { ACTIVITY_CATEGORY, logProjectFact } from "./projectActivityLog";

export async function financeFollowUpKey(
  trigger: string,
  ruleId: string,
  subject: { projectId?: string; proformaId?: string; entityId?: string; entityType?: string },
  db = getDb(),
): Promise<string | null> {
  if (trigger === "project_delivery_completed") {
    return subject.projectId ? `settlement:${subject.projectId}` : null;
  }
  if (trigger === "proforma_outcome_change" && subject.proformaId) {
    // Stay on the same award when a quotation is revised. A cross-project
    // link on a legacy record must not suppress a different project's task.
    let id = subject.proformaId;
    const visited = new Set([id]);
    for (;;) {
      const row = await db.proforma.findUnique({
        where: { id },
        select: { previousVersionId: true, projectId: true },
      });
      const previous = row?.previousVersionId;
      if (!previous || visited.has(previous) || row.projectId !== (subject.projectId ?? null)) break;
      id = previous;
      visited.add(id);
    }
    return `award:${subject.projectId ?? ""}:${id}`;
  }
  const id = subject.entityId || subject.proformaId || subject.projectId;
  return id ? `rule:${ruleId}:${subject.entityType ?? ""}:${id}`.slice(0, 240) : null;
}

export async function createFinanceFollowUp(
  data: Prisma.TaskUncheckedCreateInput & { financeFollowUpKey: string },
  projectId: string | null,
  user: AuthUser | undefined,
  todayJalali: string,
  db = getDb(),
) {
  const where = { financeFollowUpKey: data.financeFollowUpKey };
  if (await db.task.findFirst({ where, select: { id: true } })) return null;
  try {
    return await db.$transaction(async (tx) => {
      const task = await tx.task.create({ data });
      await logProjectFact({
        projectId, categoryName: ACTIVITY_CATEGORY.TRANSACTIONS,
        sourceType: "TASK", sourceId: task.id, literalText: true,
        text: `پیگیری مالی «${task.title}» برای ${task.assignedToName} با مهلت ${task.dueDateJalali} ایجاد شد.`,
      }, user, todayJalali, tx);
      return task;
    });
  } catch (error) {
    // Concurrent executions share a filtered unique index, including tasks
    // that were already completed. Propagate failures on unrelated writes.
    const exists = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
      && await db.task.findFirst({ where, select: { id: true } });
    if (exists) return null;
    throw error;
  }
}

export async function logFinanceFollowUp(
  tx: Prisma.TransactionClient,
  task: { id: string; title: string; relatedToType: string | null; relatedToId: string | null },
  entry: string,
  user: AuthUser,
  todayJalali: string,
) {
  if (!task.relatedToId) return;
  const projectId = task.relatedToType === "project" ? task.relatedToId
    : task.relatedToType === "proforma" ? (await tx.proforma.findUnique({
      where: { id: task.relatedToId }, select: { projectId: true },
    }))?.projectId : null;
  await logProjectFact({
    projectId, categoryName: ACTIVITY_CATEGORY.TRANSACTIONS,
    sourceType: "TASK", sourceId: task.id, literalText: true,
    text: `پیگیری مالی «${task.title}»\n${entry}`,
  }, user, todayJalali, tx);
}
