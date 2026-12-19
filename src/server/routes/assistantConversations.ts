import type express from "express";
import { randomUUID } from "node:crypto";
import { getDb } from "../db";
import { AuthUser, checkKeyAccess, sameAuthenticatedAccess } from "../auth";
import { findAuthUser } from "../services/userService";
import { answerWorkspaceQuestion, loadAssistantConfig, type AssistantAnswer, type WorkspaceSource } from "../services/assistant/assistantService";
import type { ReadableAttachment } from "../services/assistant/attachments";
import { authenticateBeforeBody, refuseBody } from "../requestBodies";
import { sendError } from "./types";
import { readAssistantFiles } from "./assistantFiles";
import { reviewProjectRequest } from "../services/assistant/projectIntake";
import { assistantUnavailableReason } from "../../utils/assistant";
import { registerIntakeCustomers } from "../services/assistant/intakeCustomerRegistration";
import { visibilityClause as projectVisibility } from "../services/projectService";
import { redactCustomerValue } from "../costs";
import { getTodayShamsi } from "../../dateUtils";

type Guard = (req: express.Request, res: express.Response) => Promise<AuthUser | null>;
type SavedTurn = { role: "user" | "assistant"; content: string; failed?: boolean; reportId?: string; usage?: AssistantAnswer["usage"]; documentContext?: ReadableAttachment[]; general?: boolean; source?: WorkspaceSource };

const pageSize = 30;
const summary = { id: true, title: true, updatedAt: true } as const;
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
      res.json({ success: true, conversation: { id: row.id, title: row.title, updatedAt: row.updatedAt }, turns: turns.map(({reportId: _reportId, documentContext: _context, general: _general, source: _source, ...turn}) => turn), documents: documentInfo(activeDocuments(turns)) });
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
  app.get("/api/assistant/project-intake/:id", async (req, res) => {
    try {
      res.setHeader("Cache-Control", "private, no-store");
      const user = await owner(req, res);
      if (!user) return;
      if (checkKeyAccess(user, "erp_projects", "read")) { missing(res); return; }
      const db = getDb();
      const projectId = req.params.id;
      if (!await db.project.findUnique({ where: { id: projectId }, select: { id: true } })) { missing(res); return; }
      const row = await db.projectIntakeHistory.findUnique({
        where: { userId_accessEpoch_projectId: { projectId, ...scope(user) } },
      });
      res.json({ messages: row ? JSON.parse(row.messages) : [], revision: row?.revision ?? 0, success: true });
    } catch (err) { sendError(res, err, "GET project intake"); }
  });
  app.post("/api/assistant/project-intake/customers", async (req, res) => {
    try {
      const user = await owner(req, res);
      if (!user) return;
      const denied = checkKeyAccess(user, "erp_projects", "write") || checkKeyAccess(user, "erp_customers", "write");
      if (denied) { res.status(403).json({ success: false, error: denied }); return; }
      const projectId = req.body?.projectId;
      if (projectId !== undefined && (typeof projectId !== "string" || !await getDb().project.findFirst({
        where: { id: projectId, ...projectVisibility(user) }, select: { id: true },
      }))) { missing(res); return; }
      const result = await registerIntakeCustomers(req.body, user, getTodayShamsi());
      if ("error" in result) { res.status(result.status).json({ success: false, error: result.error }); return; }
      res.status(201).json({ success: true, customer: redactCustomerValue(result.customer, user),
        relatedCustomer: redactCustomerValue(result.relatedCustomer, user) });
    } catch (err) { sendError(res, err, "POST project intake customers"); }
  });
  // The route determines the capability. A submitted flag cannot enable actions
  // or document access in a report, or give an intake draft ERP tools.
  const handleMessage = (mode: "legacy" | "report" | "intake"): express.RequestHandler => async (req, res) => {
    let release: (() => Promise<unknown>) | undefined;
    let releaseAttachmentSlot: (() => void) | null = null;
    try {
      const user = await owner(req, res); if (!user) return;
      if (mode === "intake") {
        const denied = checkKeyAccess(user, "erp_projects", "write");
        if (denied) { refuseBody(req, res, 403, denied); return; }
      }
      if (mode === "report" && req.is("multipart/form-data")) {
        refuseBody(req, res, 400, "گزارش‌گیری فقط از اطلاعات ERP انجام می‌شود.");
        return;
      }
      const files = await readAssistantFiles(req, res);
      if (!files) return;
      const { attachments } = files;
      releaseAttachmentSlot = files.release;
      if (!req.is("multipart/form-data") && req.body?.attachments !== undefined
        && (!Array.isArray(req.body.attachments) || req.body.attachments.length > 0)) {
        refuseBody(req, res, 400, "پیوست‌ها را همراه فایل پیام ارسال کنید.");
        return;
      }
      if (mode === "intake") {
        const review = await reviewProjectRequest(user, req.body?.context, attachments);
        if (!sameAuthenticatedAccess(user, await findAuthUser(user.id))) {
          res.status(403).json({ success: false, error: "دسترسی تغییر کرده است. دوباره وارد شوید." });
          return;
        }
        res.json({ success: true, ...review });
        return;
      }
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
      const docIndex = activeDocumentIndex(turns);
      const history = turns.filter((turn, index) => !turn.failed && (mode === "report" ? turn.source === "erp" : (
        turn.source === "general" || turn.source === "erp" || turn.source === "erp_general" || turn.general
        || docIndex < 0 || (!attachments.length && index >= docIndex)
      ))).map(turn => ({
        role: turn.role, content: turn.content.slice(0, 8000), source: turn.source ?? (turn.general ? "general" as const : undefined),
      }));
      const currentDocuments = turns[docIndex]?.documentContext;
      const { answer, documentContext: storedFiles, source } = await answerWorkspaceQuestion({
        history: [...history, { role: "user" as const, content: question }].slice(-20),
        user, workspace: true, priorReportId: turns.at(-1)?.reportId,
        attachmentsInput: attachments, activeDocuments: mode === "report" ? [] : currentDocuments, reportsOnly: mode === "report",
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
      const saved: SavedTurn[] = [
        ...previousTurns,
        { role: "user", content: savedQuestion, source, ...(storedFiles ? { documentContext: storedFiles } : {}), ...(attachments.length && !answer.ok ? { failed: true } : {}) },
        { role: "assistant", content: responseText(answer), source, failed: !answer.ok, reportId: answer.reports?.at(-1)?.id, usage: answer.usage },
      ];
      const title = turns.length ? row.title : question.replace(/\s+/g," ").slice(0,100);
      const updated = await db.assistantConversation.updateMany({ where: {...where, revision:row.revision, lockId}, data: {title, turns:JSON.stringify(saved), revision:{increment:1}, lockId:null, lockUntil:null} });
      if (!updated.count) { conflict(res); return; }
      release = undefined;
      res.json({success:true, ...answer, documents:documentInfo(storedFiles ?? currentDocuments), conversation:{id:row.id,title,updatedAt:new Date()}});
    } catch(err) { sendError(res, err, "POST assistant " + mode); }
    finally {
      releaseAttachmentSlot?.();
      if (release) await release().catch(err => console.error("assistant history unlock failed", err));
    }
  };
  app.post("/api/assistant/conversations/:id/messages", handleMessage("legacy"));
  app.post("/api/assistant/conversations/:id/reports", handleMessage("report"));
  app.post("/api/assistant/project-intake", handleMessage("intake"));
}
