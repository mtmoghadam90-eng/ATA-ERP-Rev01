import type express from "express";
import { randomUUID } from "node:crypto";
import { getDb } from "../db";
import { AuthUser, hasPermission } from "../auth";
import { findAuthUser } from "../services/userService";
import { askAssistant, type AssistantAnswer } from "../services/assistant/assistantService";
import { sendError } from "./types";
import { MAX_ASSISTANT_ATTACHMENTS } from "../../utils/assistantAttachments";
import { isUploadUrl } from "../uploadsDir";

type Guard = (req: express.Request, res: express.Response) => Promise<AuthUser | null>;
type SavedTurn = { role: "user" | "assistant"; content: string; failed?: boolean; reportId?: string; usage?: AssistantAnswer["usage"] };

const pageSize = 30;
const summary = { id: true, title: true, updatedAt: true } as const;
const accessShape = (user: AuthUser) => JSON.stringify([!!user.isSystemAdmin, user.role, Object.entries(user.permissions ?? {}).sort(([a],[b]) => a.localeCompare(b))]);

function readTurns(value: string): SavedTurn[] {
  return JSON.parse(value) as SavedTurn[];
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
    const user = await guard(req, res);
    if (!user) return null;
    const fresh = await findAuthUser(user.id);
    if (!fresh || !hasPermission(fresh, "assistant") || accessShape(fresh) !== accessShape(user)) {
      res.status(403).json({ success: false, error: "دسترسی تغییر کرده است؛ دوباره وارد برنامه شوید." });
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
      res.json({ success: true, conversation: { id: row.id, title: row.title, updatedAt: row.updatedAt }, turns: readTurns(row.turns).map(({reportId: _reportId, ...turn}) => turn) });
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
    try {
      const user = await owner(req, res); if (!user) return;
      const rawAttachments: unknown = req.body?.attachments ?? [];
      if (!Array.isArray(rawAttachments) || rawAttachments.length > MAX_ASSISTANT_ATTACHMENTS || !rawAttachments.every(isUploadUrl)) {
        res.status(400).json({success:false,error:"حداکثر ۳ پیوست معتبر ارسال کنید."});return;
      }
      const attachmentUrls = [...new Set(rawAttachments as string[])];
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
      const history = [...turns.filter(t => !t.failed).map(t => ({role: t.role, content: t.content.slice(0,8000)})), {role: "user" as const, content: question}].slice(-20);
      const answer = await askAssistant(history, user, turns.at(-1)?.reportId, attachmentUrls);
      const fresh = await findAuthUser(user.id);
      if (!fresh || fresh.sessionEpoch !== user.sessionEpoch || accessShape(fresh) !== accessShape(user) || !hasPermission(fresh,"assistant")) {
        res.status(403).json({success:false,error:"دسترسی تغییر کرده است؛ پاسخ نمایش داده نمی‌شود."}); return;
      }
      const savedQuestion = question + (answer.attachments?.length ? "\nپیوست‌ها: " + answer.attachments.map(f => f.name).join("، ") : "");
      const saved: SavedTurn[] = [...turns, {role:"user", content:savedQuestion}, {role:"assistant", content:responseText(answer), failed: !answer.ok, reportId:answer.reports?.at(-1)?.id, usage:answer.usage}];
      const title = turns.length ? row.title : question.replace(/\s+/g," ").slice(0,100);
      const updated = await db.assistantConversation.updateMany({ where: {...where, revision:row.revision, lockId}, data: {title, turns:JSON.stringify(saved), revision:{increment:1}, lockId:null, lockUntil:null} });
      if (!updated.count) { conflict(res); return; }
      release = undefined;
      res.json({success:true, ...answer, conversation:{id:row.id,title,updatedAt:new Date()}});
    } catch(err) { sendError(res, err, "POST assistant conversation message"); }
    finally { if (release) await release().catch(err => console.error("assistant history unlock failed", err)); }
  });
}
