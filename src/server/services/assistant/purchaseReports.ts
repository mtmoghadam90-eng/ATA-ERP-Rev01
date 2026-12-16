import { additionalCostRial, readAdditionalPurchaseCosts } from "../../../utils/purchaseOrderFees";
import { canSeeCosts, hasPermission, type AuthUser } from "../../auth";
import { getDb } from "../../db";
import { dateToJalali, jalaliToDate, normalizeJalali } from "../../dates";
import { visibilityClause as projectVisibility } from "../projectService";
import { purchaseOrderLandedCost, resolveShippingTerms, RIAL } from "../../../utils/purchaseOrderCost";

export const PURCHASE_COST_COMPONENTS = {
  customs: "هزینهٔ ترخیص گمرک (ریالی)",
  freight: "هزینهٔ حمل و باربری",
  remittance: "هزینهٔ حواله پول و کارمزد انتقال ارز",
  overhead: "مجموع هزینه‌های مازاد بر ارزش کالا",
  landed: "بهای تمام‌شدهٔ خرید کالا",
  domestic_freight: "هزینهٔ حمل داخلی",
  additional: "ردیف‌های هزینهٔ جانبی",
} as const;

export const PURCHASE_COST_BASES = {
  goods: "ارزش خرید خود کالا بدون هزینه‌های جانبی",
  landed: "بهای تمام‌شده شامل هزینه‌های جانبی ثبت‌شده",
} as const;

export const PURCHASE_COST_DATES = {
  ordered: { field: "orderDate", label: "تاریخ ثبت سفارش" },
  cleared: { field: "clearanceDate", label: "تاریخ ترخیص" },
  received: { field: "receivedDate", label: "تاریخ رسید انبار" },
} as const;

type Component = keyof typeof PURCHASE_COST_COMPONENTS;
type DateBasis = keyof typeof PURCHASE_COST_DATES;
type CostBasis = keyof typeof PURCHASE_COST_BASES;
type Group = "total" | "supplier" | "currency" | "project";
type Query = {
  component: Component | "all"; basis?: CostBasis; dateBy?: DateBasis; groupBy?: Group;
  fromDate?: string; toDate?: string; projectCode?: string; customerId?: string; supplierName?: string;
  order?: "highest" | "lowest"; sortBy?: "share" | "amount"; limit?: number;
};
type Accumulator = { samples: number; sumRatio: number; totalRial: number; basisRial: number; missing: number; invalid: number };
const empty = (): Accumulator => ({ samples: 0, sumRatio: 0, totalRial: 0, basisRial: 0, missing: 0, invalid: 0 });
const percent = (ratio: number) => Math.round(ratio * 10000) / 100;

export async function purchaseCostReport(
  query: Query, user: AuthUser, todayJalali: string, database?: ReturnType<typeof getDb>,
) {
  if (!hasPermission(user, "purchaseOrders") || !canSeeCosts(user)) {
    return { error: "این گزارش به دسترسی سفارش خرید و مشاهدهٔ هزینه‌ها نیاز دارد." };
  }
  const { component, basis = "goods", dateBy = "ordered", groupBy = "total" } = query;
  if ((component !== "all" && !Object.hasOwn(PURCHASE_COST_COMPONENTS, component))
    || !Object.hasOwn(PURCHASE_COST_BASES, basis) || !Object.hasOwn(PURCHASE_COST_DATES, dateBy)) {
    return { error: "جزء هزینه، مبنای درصد یا تاریخ گزارش معتبر نیست." };
  }
  const today = jalaliToDate(todayJalali)!;
  const from = query.fromDate ? jalaliToDate(query.fromDate) : null;
  const to = query.toDate ? jalaliToDate(query.toDate) : today;
  if ((query.fromDate && (!from || dateToJalali(from) !== normalizeJalali(query.fromDate))) ||
      !to || (query.toDate && dateToJalali(to) !== normalizeJalali(query.toDate)) || (from && from > to) || to > today) {
    return { error: "بازهٔ گزارش را با تاریخ شمسی معتبر و تا امروز مشخص کنید." };
  }
  const date = PURCHASE_COST_DATES[dateBy];
  const db = database ?? getDb();
  const scanLimit = 10000;
  const visibility = projectVisibility(user);
  const project = { ...visibility, code: query.projectCode || undefined, customerId: query.customerId || undefined };
  const rows = await db.purchaseOrder.findMany({
    where: {
      status: { not: "پیش‌نویس" },
      [date.field]: { gte: from ?? undefined, lte: to },
      ...(query.projectCode || query.customerId ? { project }
        : visibility ? { OR: [{ projectId: null }, { project }] } : {}),
      ...(query.supplierName ? { supplier: { name: { contains: query.supplierName } } } : {}),
    },
    select: {
      currency: true, exchangeRate: true, totalForeignAmount: true, customsDutyRial: true,
      shippingCostRial: true, shippingCostForeign: true, shippingCurrency: true, shippingExchangeRate: true,
      remittanceFeeRial: true, remittanceFeeForeign: true, domesticShippingRial: true, additionalCosts: true,
      supplier: groupBy === "supplier" ? { select: { id: true, name: true } } : false,
      project: groupBy === "project" ? { select: { code: true, name: true } } : false,
    },
    take: scanLimit + 1,
  });
  if (rows.length > scanLimit) return { error: "بازه را محدودتر کنید. بیش از ۱۰٬۰۰۰ سفارش در این بازه ثبت شده است." };

  const components = component === "all" ? Object.keys(PURCHASE_COST_COMPONENTS) as Component[] : [component];
  const overall = components.map(empty);
  const groups = new Map<string, { label: string; totals: Accumulator[] }>();
  for (const row of rows) {
    const rate = row.currency === RIAL ? 1 : Number(row.exchangeRate);
    const value = Number(row.totalForeignAmount) * rate;
    const shipping = resolveShippingTerms(row.currency, rate, row.shippingCurrency, row.shippingExchangeRate);
    const foreignFreight = Number(row.shippingCostForeign);
    const remittanceRial = Number(row.remittanceFeeRial);
    const freightRial = Number(row.shippingCostRial);
    const customs = Number(row.customsDutyRial);
    const domestic = Number(row.domesticShippingRial ?? 0);
    const additional = readAdditionalPurchaseCosts(row.additionalCosts).reduce((sum, cost) => sum + additionalCostRial(cost), 0);
    const remittanceForeign = Number(row.remittanceFeeForeign);
    const freightKnown = foreignFreight === 0 || shipping.rate > 0;
    const landed = purchaseOrderLandedCost({
      goodsForeign: Number(row.totalForeignAmount), orderRate: rate, remittanceFeeForeign: remittanceForeign,
      shippingCost: foreignFreight, shipping, rialCosts: customs + freightRial + remittanceRial + domestic + additional,
    }).rial;
    const costs: Record<Component, number | null> = {
      customs,
      freight: freightKnown ? freightRial + foreignFreight * shipping.rate : null,
      remittance: remittanceRial + remittanceForeign * rate,
      overhead: freightKnown ? landed - value : null,
      landed: freightKnown ? landed : null,
      domestic_freight: domestic,
      additional,
    };
    const denominator = basis === "goods" ? value : costs.landed;
    let groupTotals: Accumulator[] | undefined;
    if (groupBy !== "total") {
      const key = groupBy === "supplier" ? row.supplier?.id : groupBy === "project" ? row.project?.code : row.currency;
      const label = groupBy === "supplier" ? row.supplier?.name
        : groupBy === "project" ? (row.project && `${row.project.code} · ${row.project.name}`) : row.currency;
      const group = groups.get(key ?? "") ?? { label: label || "ثبت‌نشده", totals: components.map(empty) };
      groups.set(key ?? "", group);
      groupTotals = group.totals;
    }
    for (const [index, key] of components.entries()) {
      const cost = costs[key];
      for (const totals of [overall[index], groupTotals?.[index]]) {
        if (!totals) continue;
        if (rate <= 0 || value <= 0 || denominator === null || denominator <= 0 || cost === null) {
          totals.invalid++;
        } else if (cost <= 0) {
          totals.missing++;
        } else {
          totals.samples++;
          totals.sumRatio += cost / denominator;
          totals.totalRial += cost;
          totals.basisRial += denominator;
        }
      }
    }
  }

  const summarize = (totals: Accumulator[]) => totals.map((item, index) => ({
    label: PURCHASE_COST_COMPONENTS[components[index]], samples: item.samples,
    missing: item.missing, invalid: item.invalid, totalRial: item.totalRial,
    averagePercent: item.samples ? percent(item.sumRatio / item.samples) : null,
    weightedPercent: item.samples ? percent(item.totalRial / item.basisRial) : null,
  }));
  const order = query.order === "lowest" ? 1 : -1;
  const rank = (result: ReturnType<typeof summarize>[number]) =>
    query.sortBy === "amount" ? result.totalRial : result.weightedPercent ?? 0;
  const grouped = [...groups.values()].map(group => ({ label: group.label, components: summarize(group.totals) }));
  grouped.sort((a, b) => {
    const sortIndex = component === "all" ? components.indexOf("landed") : 0;
    const left = a.components[sortIndex], right = b.components[sortIndex];
    return Number(!left.samples) - Number(!right.samples) || order * (rank(left) - rank(right)) || a.label.localeCompare(b.label, "fa");
  });
  return {
    basisLabel: PURCHASE_COST_BASES[basis], dateLabel: date.label, groupBy, component,
    from: dateToJalali(from), to: dateToJalali(to), projectCode: query.projectCode, supplierName: query.supplierName,
    scanned: rows.length, components: summarize(overall), groupCount: grouped.length,
    groups: grouped.slice(0, Math.min(20, Math.max(1, query.limit ?? 10))),
  };
}
