import { getDb } from "../../db";
import type { ChatRequest, ChatResult } from "./provider";

export function validTokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647 ? value : null;
}

export async function recordAssistantUsage(request: ChatRequest, result: ChatResult): Promise<void> {
  if (!request.usageContext) return;
  await getDb().assistantUsage.create({
    data: {
      userId: request.usageContext.userId,
      feature: request.usageContext.feature,
      model: request.model.slice(0,300),
      promptTokens: validTokenCount(result.usage?.promptTokens),
      completionTokens: validTokenCount(result.usage?.completionTokens),
      ok: result.ok,
    },
  });
}

async function period(userId: string, since: Date) {
  const db = getDb();
  const where = { userId, createdAt: { gte: since } };
  const [total, unknownCalls, failedCalls] = await Promise.all([
    db.assistantUsage.aggregate({where, _count: {_all:true}, _sum:{promptTokens:true,completionTokens:true}}),
    db.assistantUsage.count({where:{...where, OR:[{promptTokens:null},{completionTokens:null}]}}),
    db.assistantUsage.count({where:{...where,ok:false}}),
  ]);
  return {calls:total._count._all, unknownCalls, failedCalls, promptTokens:total._sum.promptTokens ?? 0, completionTokens:total._sum.completionTokens ?? 0};
}
export async function assistantUsageSummary(userId: string, now = new Date()) {
  const since = new Date(now.getTime() - 30*24*60*60*1000);
  const [day, month] = await Promise.all([period(userId,new Date(now.getTime()-24*60*60*1000)),period(userId,since)]);
  return {day,month,since:since.toISOString()};
}
