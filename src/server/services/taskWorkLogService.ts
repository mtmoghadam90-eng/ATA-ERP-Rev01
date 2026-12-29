import { getDb } from "../db";
import type { AuthUser } from "../auth";
import { completionNoteRefusal, visibilityClause } from "./taskService";
import { attachmentListColumn, normalizeAttachments, parseAttachmentList } from "../../utils/attachments";
import { TASK_CANCELLED, TASK_DONE } from "../../utils/workBoard";
import { FINANCIAL_FOLLOW_UP_KIND } from "../../utils/salesFollowUp";
import { getTodayShamsi } from "../../dateUtils";
import { dateToJalali, jalaliToDate, normalizeJalali, toAsciiDigits } from "../dates";
import { logFinanceFollowUp } from "./financeFollowUp";

// A task's existing visibility is also the conversation's visibility. No
// client-supplied author, timestamp, kind or status is accepted on this path.
export async function listTaskWorkLogs(id: string, user: AuthUser, page = 1, db = getDb()) {
  const visibility = visibilityClause(user);
  const task = await db.task.findFirst({ where: visibility ? { AND: [{ id }, visibility] } : { id }, select: { id: true } });
  if (!task) return null;
  const currentPage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const rows = await db.taskWorkLog.findMany({
    where: { taskId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (currentPage - 1) * 50, take: 51,
  });
  return {
    rows: rows.slice(0, 50).map((row) => ({ ...row, attachments: parseAttachmentList(row.attachments) })),
    hasMore: rows.length > 50,
  };
}

export async function addTaskWorkLog(
  id: string,
  body: { text?: unknown; attachments?: unknown; nextAction?: { text?: unknown; date?: unknown } | null },
  user: AuthUser,
  db = getDb(),
) {
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const files = normalizeAttachments(body.attachments);
  if (!text && files.length === 0 && !body.nextAction) throw new Error("شرح کار یا فایل پیوست را وارد کنید.");
  if (text.length > 20000) throw new Error("شرح کار نباید بیشتر از ۲۰۰۰۰ نویسه باشد.");
  if (files.some((f) => !/^\/uploads\/[a-zA-Z0-9_./%-]+$/.test(f.url) || f.url.includes(".."))) {
    throw new Error("فایل پیوست باید در سامانه بارگذاری شده باشد.");
  }
  const visibility = visibilityClause(user);
  // Serializable keeps a simultaneous completion from slipping between the
  // open-task check and the append. Neither task status nor completion fields
  // are written here, and concurrent reports never replace one another.
  return db.$transaction(async (tx) => {
    const task = await tx.task.findFirst({ where: visibility ? { AND: [{ id }, visibility] } : { id } });
    if (!task) return null;
    if (task.status === TASK_DONE || task.status === TASK_CANCELLED) {
      throw new Error("برای وظیفهٔ بسته‌شده نمی‌توان شرح کار جدید ثبت کرد.");
    }
    const financial = task.taskKind === FINANCIAL_FOLLOW_UP_KIND;
    let nextActionText: string | null = null;
    let nextActionDateJalali: string | null = null;
    if (body.nextAction != null) {
      if (!financial) throw new Error("این اقدام بعدی برای وظیفهٔ پیگیری مالی است.");
      nextActionText = typeof body.nextAction.text === "string" ? body.nextAction.text.trim() : "";
      if (!nextActionText || nextActionText.length > 2000) {
        throw new Error("شرح اقدام بعدی را در حداکثر ۲۰۰۰ نویسه وارد کنید.");
      }
      const rawDate = typeof body.nextAction.date === "string" ? toAsciiDigits(body.nextAction.date.trim()) : "";
      const dueDate = jalaliToDate(rawDate);
      nextActionDateJalali = dateToJalali(dueDate);
      if (!/^(?:1[2-5]\d{2}|1600)\/\d{1,2}\/\d{1,2}$/.test(rawDate)
        || !nextActionDateJalali || nextActionDateJalali !== normalizeJalali(rawDate)) {
        throw new Error("تاریخ شمسی اقدام بعدی معتبر نیست.");
      }
      await tx.task.update({
        where: { id },
        data: { dueDate, dueDateJalali: nextActionDateJalali, dueDateByAssignee: false },
      });
    }
    const row = await tx.taskWorkLog.create({ data: {
      taskId: id, text: text || null, attachments: attachmentListColumn(files),
      authorUserId: user.id, authorName: user.fullName || "کاربر", createdAt: new Date(),
      ...(financial ? { kind: "FINANCE_PROGRESS", nextActionText, nextActionDateJalali } : {}),
    } });
    if (financial) {
      const entry = [
        text ? `نتیجهٔ پیگیری: ${text}` : "",
        files.length ? `پیوست‌های ثبت‌شده در وظیفه: ${files.map((file) => file.name).join("، ")}` : "",
        nextActionText ? `اقدام بعدی در ${nextActionDateJalali}: ${nextActionText}` : "",
      ].filter(Boolean).join("\n");
      await logFinanceFollowUp(tx, task, entry, user, getTodayShamsi());
    }
    return { ...row, attachments: files };
  }, { isolationLevel: "Serializable" });
}

export async function correctTaskCompletionNote(
  id: string,
  body: { completionNote?: unknown; previousNote?: unknown },
  user: AuthUser,
  db = getDb(),
) {
  if (typeof body.completionNote !== "string") throw new Error("شرح کار نامعتبر است.");
  const completionNote = body.completionNote.trim() || null;
  if ((completionNote?.length ?? 0) > 20000) throw new Error("شرح کار نباید بیشتر از ۲۰۰۰۰ نویسه باشد.");

  const visibility = visibilityClause(user);
  return db.$transaction(async (tx) => {
    const task = await tx.task.findFirst({ where: visibility ? { AND: [{ id }, visibility] } : { id } });
    if (!task) return null;
    if (task.status !== TASK_DONE) throw new Error("فقط شرح کار وظیفهٔ انجام‌شده قابل ویرایش است.");
    const refusal = completionNoteRefusal(task.taskKind);
    if (refusal) throw new Error(refusal);

    const previous = task.completionNote ?? null;
    if (completionNote === previous) return { completionNote };
    if (body.previousNote !== previous) {
      throw new Error("شرح کار هم‌زمان تغییر کرده است؛ فرم را دوباره باز کنید.");
    }

    await tx.task.update({ where: { id }, data: { completionNote } });
    await tx.taskWorkLog.create({ data: {
      taskId: id, kind: "COMPLETION_NOTE", text: completionNote,
      authorUserId: user.id, authorName: user.fullName || "کاربر", createdAt: new Date(),
    } });
    if (task.taskKind === FINANCIAL_FOLLOW_UP_KIND) {
      await logFinanceFollowUp(tx, task,
        completionNote ? `ویرایش شرح اتمام: ${completionNote}` : "شرح اتمام پاک شد.",
        user, getTodayShamsi());
    }
    return { completionNote };
  }, { isolationLevel: "Serializable" });
}
