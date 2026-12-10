import { canSeeCosts, hasPermission, type AuthUser } from "../../auth";
import { getDb } from "../../db";
import { dateToJalali, jalaliToDate, normalizeJalali } from "../../dates";
import { visibilityClause as projectVisibility } from "../projectService";

type RemittanceQuery = { fromDate?: string; toDate?: string; projectCode?: string; customerId?: string };

export async function purchaseRemittanceReport(
  query: RemittanceQuery, user: AuthUser, todayJalali: string, database?: ReturnType<typeof getDb>,
) {
  if (!hasPermission(user, "purchaseOrders") || !canSeeCosts(user)) {
    return { error: "این گزارش به دسترسی سفارش خرید و مشاهدهٔ هزینه‌ها نیاز دارد." };
  }
  const today = jalaliToDate(todayJalali)!;
  const from = query.fromDate ? jalaliToDate(query.fromDate) : null;
  const to = query.toDate ? jalaliToDate(query.toDate) : today;
  if ((query.fromDate && (!from || dateToJalali(from) !== normalizeJalali(query.fromDate))) ||
      !to || (query.toDate && dateToJalali(to) !== normalizeJalali(query.toDate)) || (from && from > to) || to > today) {
    return { error: "بازهٔ تاریخ ثبت سفارش را با تاریخ شمسی معتبر و تا امروز مشخص کنید." };
  }
  const db = database ?? getDb();
  const limit = 10000;
  const rows = await db.purchaseOrder.findMany({
    where: {
      status: { not: "پیش‌نویس" },
      orderDate: { gte: from ?? undefined, lte: to },
      ...((query.projectCode || query.customerId) ? { project: {
        ...projectVisibility(user), code: query.projectCode || undefined, customerId: query.customerId || undefined,
      } } : {}),
    },
    select: { exchangeRate: true, totalForeignAmount: true, remittanceFeeRial: true, remittanceFeeForeign: true },
    take: limit + 1,
  });
  if (rows.length > limit) return { error: "بازه را محدودتر کنید. بیش از ۱۰٬۰۰۰ سفارش در این بازه ثبت شده است." };

  let ratioTotal = 0;
  let feeTotal = 0;
  let goodsTotal = 0;
  let sampleCount = 0;
  let missingFeeCount = 0;
  let invalidGoodsCount = 0;
  for (const row of rows) {
    const rate = Number(row.exchangeRate);
    const goods = Number(row.totalForeignAmount) * rate;
    if (goods <= 0 || rate <= 0) { invalidGoodsCount++; continue; }
    const fee = Number(row.remittanceFeeRial) + Number(row.remittanceFeeForeign) * rate;
    if (fee <= 0) { missingFeeCount++; continue; }
    sampleCount++;
    ratioTotal += fee / goods;
    feeTotal += fee;
    goodsTotal += goods;
  }
  return {
    from: dateToJalali(from), to: dateToJalali(to), projectCode: query.projectCode,
    sampleCount, totalOrders: rows.length, missingFeeCount, invalidGoodsCount,
    averagePercent: sampleCount ? Math.round(ratioTotal * 10_000 / sampleCount) / 100 : null,
    weightedPercent: sampleCount ? Math.round(feeTotal * 10_000 / goodsTotal) / 100 : null,
  };
}
