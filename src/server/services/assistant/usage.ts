import { getDb } from "../../db";
import { loadSettings } from "../../settings";
import { hasPermission, type AuthUser } from "../../auth";
import { tariffFor, estimateAssistantCost, estimatedReservation, exceedsAssistantBudget, type AssistantTariff } from "../../../utils/assistantBudget";
import type { ChatRequest, ChatResult } from "./provider";

export function validTokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647 ? value : null;
}

type Reservation = { id: string; tariff: AssistantTariff | null; reserved: number | null };
const DAY_MS = 86400000;
export async function reserveAssistantUsage(request: ChatRequest, bodyBytes: number): Promise<Reservation | {error:string}> {
  if (!request.usageContext) throw new Error("Missing usage context");
  const ctx = request.usageContext;
  const tariff = tariffFor((await loadSettings())?.assistant?.tariff, request.baseUrl, request.model);
  const reserved = tariff ? estimatedReservation(tariff, bodyBytes, request.maxTokens) : null;
  const now = new Date();
  // Serializable range read plus insert: competing reservations cannot both
  // consume the same remaining quota. A deadlock/DB failure denies the call.
  return getDb().$transaction(async tx => {
    const user = await tx.user.findUnique({where:{id:ctx.userId},select:{isActive:true,isSystemAdmin:true,permissions:true,role:true,sessionEpoch:true,assistantDailyBudgetRial:true,assistantMonthlyBudgetRial:true}});
    if (!user?.isActive) return {error:"کاربر فعال نیست."};
    let permissions: AuthUser["permissions"];
    try { permissions = user.permissions ? JSON.parse(user.permissions) : undefined; } catch { permissions = {}; }
    const fresh: AuthUser = {id:ctx.userId,isSystemAdmin:user.isSystemAdmin,role:user.role,permissions,sessionEpoch:user.sessionEpoch};
    const shape = (u: AuthUser) => JSON.stringify([!!u.isSystemAdmin,u.role,Object.entries(u.permissions ?? {}).sort(([a],[b])=>a.localeCompare(b))]);
    if (ctx.actor && (shape(fresh) !== shape(ctx.actor) || (ctx.actor.sessionEpoch !== undefined && ctx.actor.sessionEpoch !== user.sessionEpoch))) return {error:"دسترسی کاربر در طول پردازش تغییر کرده است."};
    if (!hasPermission(fresh,ctx.feature === "connection-test" ? "settings" : "assistant")) return {error:"دسترسی هوش مصنوعی فعال نیست."};
    const day = user.assistantDailyBudgetRial ?? 0;
    const month = user.assistantMonthlyBudgetRial ?? 0;
    if ((day || month) && reserved === null) return {error:"برای کنترل سقف مصرف، تعرفه معتبر مدل را در تنظیمات وارد کنید."};
    if (reserved !== null) {
      for (const [limit,days,label] of [[day,1,"۲۴ ساعت"],[month,30,"۳۰ روز"]] as const) {
        if (!limit) continue;
        const sums = await tx.assistantUsage.aggregate({where:{userId:ctx.userId,createdAt:{gte:new Date(now.getTime()-days*DAY_MS)}},_sum:{estimatedCostRial:true,reservedCostRial:true}});
        const used = (sums._sum.estimatedCostRial ?? 0)+(sums._sum.reservedCostRial ?? 0);
        if (exceedsAssistantBudget(limit,used,reserved)) return {error:"سقف مصرف "+label+" برای این درخواست کافی نیست."};
      }
    }
    const row = await tx.assistantUsage.create({data:{userId:ctx.userId,feature:ctx.feature,model:request.model.slice(0,300),reservedCostRial:reserved,pending:true,ok:false,createdAt:now},select:{id:true}});
    return {id:row.id,tariff,reserved};
  }, {isolationLevel:"Serializable"});
}
export async function settleAssistantUsage(reservation: Reservation, result: ChatResult): Promise<void> {
  const prompt = validTokenCount(result.usage?.promptTokens);
  const completion = validTokenCount(result.usage?.completionTokens);
  const cost = reservation.tariff && prompt !== null && completion !== null ? estimateAssistantCost(reservation.tariff,prompt,completion) : null;
  await getDb().assistantUsage.update({where:{id:reservation.id},data:{promptTokens:prompt,completionTokens:completion,estimatedCostRial:cost,reservedCostRial:cost === null ? reservation.reserved : null,pending:false,ok:result.ok}});
}
async function period(userId: string, since: Date) {
  const db = getDb();
  const where = { userId, createdAt: { gte: since } };
  const [total, unknownCalls, failedCalls, unpricedCalls] = await Promise.all([
    db.assistantUsage.aggregate({where, _count: {_all:true}, _sum:{promptTokens:true,completionTokens:true,estimatedCostRial:true,reservedCostRial:true}}),
    db.assistantUsage.count({where:{...where, OR:[{promptTokens:null},{completionTokens:null}]}}),
    db.assistantUsage.count({where:{...where,ok:false,pending:false}}),
    db.assistantUsage.count({where:{...where,estimatedCostRial:null,reservedCostRial:null}}),
  ]);
  return {calls:total._count._all, unknownCalls, failedCalls, unpricedCalls, promptTokens:total._sum.promptTokens ?? 0, completionTokens:total._sum.completionTokens ?? 0,estimatedCostRial:total._sum.estimatedCostRial ?? 0,reservedCostRial:total._sum.reservedCostRial ?? 0};
}
export async function assistantUsageSummary(userId: string, now = new Date()) {
  const since = new Date(now.getTime() - 30*DAY_MS);
  const [day, month] = await Promise.all([period(userId,new Date(now.getTime()-DAY_MS)),period(userId,since)]);
  return {day,month,since:since.toISOString()};
}
