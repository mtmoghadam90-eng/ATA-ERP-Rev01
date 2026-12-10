import type express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { getDb } from "../db";
import { AuthUser, sameAuthenticatedAccess } from "../auth";
import { findAuthUser } from "../services/userService";
import { answerWorkspaceQuestion, loadAssistantConfig, type AssistantAnswer } from "../services/assistant/assistantService";
import type { AssistantInputFile, ReadableAttachment } from "../services/assistant/attachments";
import { authenticateBeforeBody, createRequestSlots, readRequestBody, refuseBody } from "../requestBodies";
import { sendError } from "./types";
import { assistantAttachmentProblem, MAX_ASSISTANT_ATTACHMENTS, MAX_ASSISTANT_ATTACHMENT_BYTES } from "../../utils/assistantAttachments";
import { assistantUnavailableReason } from "../../utils/assistant";

type Guard = (req: express.Request, res: express.Response) => Promise<AuthUser | null>;
type SavedTurn = { role: "user" | "assistant"; content: string; failed?: boolean; reportId?: string; usage?: AssistantAnswer["usage"]; documentContext?: ReadableAttachment[]; general?: boolean };

const pageSize = 30;
const summary = { id: true, title: true, updatedAt: true } as const;
const MAX_MULTIPART_BYTES = MAX_ASSISTANT_ATTACHMENTS * MAX_ASSISTANT_ATTACHMENT_BYTES + 64 * 1024;
const parseAttachments = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: {
    fileSize: MAX_ASSISTANT_ATTACHMENT_BYTES + 1,
    files: MAX_ASSISTANT_ATTACHMENTS,
    fields: 1,
    fieldSize: 32 * 1024,
    parts: MAX_ASSISTANT_ATTACHMENTS + 2,
  },
}).array("attachments", MAX_ASSISTANT_ATTACHMENTS);

function readTurns(value: string): SavedTurn[] {
  return JSON.parse(value) as SavedTurn[];
}
// The last attachment batch is the active document source for this private
// conversation. Keep bounded extracted text only, never raw files or images.
function activeDocumentIndex(turns: SavedTurn[]): number {
  for (let i=turns.length-1;i>=0;i--) if (turns[i].role === "user" && turns[i].documentContext?.length) return i;
  return -1;
}
function activeDocuments(turns: SavedTurn[]): ReadableAttachment[] | undefined {
  return turns[activeDocumentIndex(turns)]?.documentContext;
}
function documentInfo(files?: ReadableAttachment[]) {
  return files?.map(f => ({name:f.name,read:!!f.text,problem:f.problem})) ?? [];
}
function responseText(answer: AssistantAnswer): string {
  const reports = (answer.reports ?? []).map(r =>
    `گزارش: ${r.measured} — تعداد نمونه: ${r.sampleCount}؛ میانگین: ${r.averageDays ?? "نامشخص"} ${r.unit}؛ میانه: ${r.medianDays ?? "نامشخص"} ${r.unit}.`);
  const proposalNote = answer.proposals?.length ? ["پیشنهاد اقدام در پاسخ اولیه نمایش داده شد؛ وضعیت ثبت آن از گزارش عملکرد ERP قابل بررسی است."] : [];
  return [answer.ok ? answer.reply : answer.error, ...reports, ...proposalNote].filter(Boolean).join("\n\n") || "پاسخ بدون متن.";
}

export function registerConversationRoutes(app: express.Express, guard: Guard): void {
  const takeAttachmentSlot = createRequestSlots(2);
  // History may contain earlier cost and customer data. A permission change
  // revokes the whole previous epoch, rather than trying to redact model prose.
  const owner = async (req: express.Request, res: express.Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const user = await authenticateBeforeBody(req, res, guard);
    if (!user) return null;
    const fresh = await findAuthUser(user.id);
    if (!fresh || !sameAuthenticatedAccess(user, fresh)) {
      refuseBody(req, res, 403, "دسترسی تغییر کرده است؛ دوباره وارد برنامه شوید.");
      return null;
    }
    return fresh;
  };
  const scope = (user: {id: string; sessionEpoch: number}) => ({ userId: user.id, accessEpoch: user.sessionEpoch });
  const missing = (res: express.Response) => res.status(404).json({ success: false, error: "گفتگو یافت نشد." });
  const conflict = (res: express.Response) => res.status(409).json({ success: false, error: "گفتگو در حال پردازش است یا تغییر کرده؛ دوباره آن را باز کنید." });
  app.get("/api/assistant/conversations", async (req, res) => {
    try {
      const user = await owner(req, res); if (!user) return;
      const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0,200) : "";
      const page = Math.min(10000, Math.max(1, Math.floor(Number(req.query.page) || 1)));
      const where = { ...scope(user), ...(search ? { title: { contains: search } } : {}) };
      const db = getDb();
      const [rows, total] = await Promise.all([
        db.assistantConversation.findMany({ where, select: summary, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (page-1)*pageSize, take: pageSize }),
        db.assistantConversation.count({ where }),
      ]);
      res.json({ success: true, rows, total });
    } catch(err) { sendError(res, err, "GET assistant conversations"); }
  });
  app.post("/api/assistant/conversations", async (req, res) => {
    try {
      const user = await owner(req, res); if (!user) return;
      const conversation = await getDb().assistantConversation.create({ data: { ...scope(user), title: "گفتگوی جدید", turns: "[]" }, select: summary });
      res.json({ success: true, conversation });
    } catch(err) { sendError(res, err, "POST assistant conversations"); }
  });
  app.get("/api/assistant/conversations/:id", async (req, res) => {
    try {
      const user = await owner(req, res); if (!user) return;
      const row = await getDb().assistantConversation.findFirst({ where: { id: req.params.id, ...scope(user) } });
      if (!row) { missing(res); return; }
      const turns = readTurns(row.turns);
      res.json({ success: true, conversation: { id: row.id, title: row.title, updatedAt: row.updatedAt }, turns: turns.map(({reportId: _reportId, documentContext: _context, general: _general, ...turn}) => turn), documents: documentInfo(activeDocuments(turns)) });
    } catch(err) { sendError(res, err, "GET assistant conversation"); }
  });
  app.delete("/api/assistant/conversations/:id", async (req, res) => {
    try {
      const user = await owner(req, res); if (!user) return;
      const db = getDb();
      const row = await db.assistantConversation.findFirst({ where: { id: req.params.id, ...scope(user) }, select: { id: true, revision: true } });
      if (!row) { missing(res); return; }
      const result = await db.assistantConversation.deleteMany({ where: { id: row.id, ...scope(user), revision: row.revision, OR: [{ lockId: null }, { lockUntil: { lt: new Date() } }] } });
      if (!result.count) { conflict(res); return; }
      res.json({ success: true, deleted: true });
    } catch(err) { sendError(res, err, "DELETE assistant conversation"); }
  });
  app.post("/api/assistant/conversations/:id/messages", async (req, res) => {
    let release: (() => Promise<unknown>) | undefined;
    let releaseAttachmentSlot: (() => void) | null = null;
    try {
      const user = await owner(req, res); if (!user) return;
      const attachments: AssistantInputFile[] = [];
      if (req.is("multipart/form-data")) {
        const config = await loadAssistantConfig();
        if (!config.enabled) {
          refuseBody(req, res, 503, assistantUnavailableReason(config, false));
          return;
        }
        releaseAttachmentSlot = takeAttachmentSlot();
        if (!releaseAttachmentSlot) {
          refuseBody(req, res, 429, "درخواست‌های دارای پیوست در حال پردازش‌اند. کمی صبر کنید و دوباره تلاش کنید.");
          return;
        }
        if (Number(req.headers["content-length"]) > MAX_MULTIPART_BYTES) {
          refuseBody(req, res, 413, "حجم پیوست‌های درخواست بیش از حد مجاز است.");
          return;
        }
        try {
          if (!await readRequestBody(req, res, parseAttachments, { timeoutMs: 120_000, wireLimit: MAX_MULTIPART_BYTES })) return;
        } catch (err) {
          const oversized = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE";
          refuseBody(req, res, oversized ? 413 : 400, oversized
            ? "حجم هر پیوست نباید بیشتر از ۱۲ مگابایت باشد."
            : "پیام و حداکثر ۳ فایل معتبر ارسال کنید.");
          return;
        }
        for (const file of (req.files as Express.Multer.File[] | undefined) ?? []) {
          const problem = assistantAttachmentProblem({ name: file.originalname, size: file.size });
          if (problem) {
            refuseBody(req, res, 400, problem);
            return;
          }
          attachments.push({ name: file.originalname.slice(-255), buffer: file.buffer });
        }
      } else if (req.body?.attachments !== undefined
        && (!Array.isArray(req.body.attachments) || req.body.attachments.length > 0)) {
        refuseBody(req, res, 400, "پیوست‌ها را همراه فایل پیام ارسال کنید.");
        return;
      }
      const mode = req.body?.mode;
      if (mode !== undefined && mode !== "general") {
        refuseBody(req, res, 400, "نوع پرسش معتبر نیست.");
        return;
      }
      const general = mode === "general";
      const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
      if (!question || question.length > 8000) { res.status(400).json({ success: false, error: "پیام باید بین ۱ تا ۸۰۰۰ نویسه باشد." }); return; }
      const db = getDb();
      const where = { id: req.params.id, ...scope(user) };
      const row = await db.assistantConversation.findFirst({ where });
      if (!row) { missing(res); return; }
      const turns = readTurns(row.turns);
      if (turns.length >= 1000) { res.status(400).json({ success: false, error: "ظرفیت این گفتگو تکمیل شده؛ گفتگوی جدید بسازید." }); return; }
      const lockId = randomUUID();
      const lock = await db.assistantConversation.updateMany({ where: { ...where, revision: row.revision, OR: [{lockId: null}, {lockUntil: {lt: new Date()}}] }, data: {lockId, lockUntil: new Date(Date.now()+60*60*1000)} });
      if (!lock.count) { conflict(res); return; }
      release = () => db.assistantConversation.updateMany({ where: {...where, lockId}, data: {lockId: null, lockUntil: null} });
      // A real upload starts a new context boundary, not a new visible chat.
      // Only server-owned attachment metadata can establish this boundary.
      // Old user and assistant messages must never reach the replacement source.
      const docIndex = activeDocumentIndex(turns);
      const scopedTurns = attachments.length ? [] : docIndex >= 0 ? turns.slice(docIndex) : turns;
      const matchingTurns = scopedTurns.filter(t => !!t.general === general);
      const history = [
        ...matchingTurns.filter(t => !t.failed).map(t => ({ role: t.role, content: t.content.slice(0, 8000) })),
        { role: "user" as const, content: question },
      ].slice(-20);
      const currentDocuments = turns[docIndex]?.documentContext;
      const { answer, documentContext: storedFiles } = await answerWorkspaceQuestion({
        history, user, general, priorReportId: matchingTurns.at(-1)?.reportId,
        attachmentsInput: attachments, activeDocuments: currentDocuments,
      });
      const fresh = await findAuthUser(user.id);
      if (!sameAuthenticatedAccess(user, fresh)) {
        res.status(403).json({success:false,error:"دسترسی تغییر کرده است؛ پاسخ نمایش داده نمی‌شود."}); return;
      }
      if (storedFiles) {
        const config = await loadAssistantConfig();
        if (!config.enabled) {
          refuseBody(req, res, 503, assistantUnavailableReason(config, false));
          return;
        }
      }
      const savedQuestion = question + (attachments.length ? "\nپیوست‌ها: " + attachments.map(f => f.name).join("، ") : "");
      const previousTurns = storedFiles ? turns.map(({documentContext: _context, ...turn}) => turn) : turns;
      const questionMode = general ? { general: true } : {};
      const saved: SavedTurn[] = [
        ...previousTurns,
        { role: "user", content: savedQuestion, ...questionMode, ...(storedFiles ? { documentContext: storedFiles } : {}), ...(attachments.length && !answer.ok ? { failed: true } : {}) },
        { role: "assistant", content: responseText(answer), ...questionMode, failed: !answer.ok, reportId: answer.reports?.at(-1)?.id, usage: answer.usage },
      ];
      const title = turns.length ? row.title : question.replace(/\s+/g," ").slice(0,100);
      const updated = await db.assistantConversation.updateMany({ where: {...where, revision:row.revision, lockId}, data: {title, turns:JSON.stringify(saved), revision:{increment:1}, lockId:null, lockUntil:null} });
      if (!updated.count) { conflict(res); return; }
      release = undefined;
      res.json({success:true, ...answer, documents:documentInfo(storedFiles ?? currentDocuments), conversation:{id:row.id,title,updatedAt:new Date()}});
    } catch(err) { sendError(res, err, "POST assistant conversation message"); }
    finally {
      releaseAttachmentSlot?.();
      if (release) await release().catch(err => console.error("assistant history unlock failed", err));
    }
  });
}
