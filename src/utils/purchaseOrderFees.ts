import { RIAL, resolveShippingTerms } from "./purchaseOrderCost";

export interface AdditionalPurchaseCost {
  id: string;
  label: string;
  amount: number;
  currency: string;
  rate: number;
}

export interface PurchaseRateSnapshot {
  currency: string;
  rate: number;
  source: string | null;
  quotedAt: string;
  recordedAt: string;
  signature: string;
}
export type PurchaseRateSnapshots = Record<string, PurchaseRateSnapshot>;

function parsedJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

export function readAdditionalPurchaseCosts(raw: unknown): AdditionalPurchaseCost[] {
  const rows = parsedJson(raw);
  return Array.isArray(rows) ? rows : [];
}

export function readPurchaseRateSnapshots(raw: unknown): PurchaseRateSnapshots {
  const value = parsedJson(raw);
  return value && typeof value === "object" && !Array.isArray(value) ? value as PurchaseRateSnapshots : {};
}

export function additionalCostRial(row: AdditionalPurchaseCost): number {
  return row.amount * (row.currency === RIAL ? 1 : row.rate);
}

export function purchaseFeesError(rows: AdditionalPurchaseCost[]): string | undefined {
  const invalid = rows.find(row => !row.label.trim() || !row.currency.trim() || !Number.isFinite(row.amount) || row.amount <= 0
    || (row.currency !== RIAL && (!Number.isFinite(row.rate) || row.rate <= 0)));
  if (invalid) return "برای هر هزینهٔ جانبی عنوان، مبلغ و ارز مشخص کنید و نرخ هزینه‌های ارزی را وارد کنید.";
  if (rows.length > 30) return "حداکثر ۳۰ ردیف هزینهٔ جانبی مجاز است.";
}

export function normalizeAdditionalPurchaseCosts(value: unknown): AdditionalPurchaseCost[] {
  if (!Array.isArray(value)) throw new Error("فهرست هزینه‌های جانبی معتبر نیست.");
  const rows = value.map(row => ({
    id: typeof row?.id === "string" ? row.id : "",
    label: typeof row?.label === "string" ? row.label.trim().slice(0, 140) : "",
    currency: typeof row?.currency === "string" ? row.currency.trim().slice(0, 20) : "",
    amount: typeof row?.amount === "number" ? row.amount : 0,
    rate: row?.currency === RIAL ? 1 : typeof row?.rate === "number" ? row.rate : 0,
  }));
  const error = purchaseFeesError(rows);
  if (error) throw new Error(error);
  if (rows.some(row => !/^[a-zA-Z0-9-]{1,60}$/.test(row.id)) || new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error("شناسهٔ ردیف هزینهٔ جانبی معتبر نیست.");
  }
  return rows;
}

const marketCodes: Record<string, string> = {
  "دلار": "USD", "دلار آمریکا": "USD", "یورو": "EUR", "درهم": "AED", "درهم امارات": "AED", "یوان": "CNY",
  USD: "USD", EUR: "EUR", AED: "AED", CNY: "CNY",
};

interface PurchaseFees {
  currency?: string;
  exchangeRate?: unknown;
  shippingCurrency?: string | null;
  shippingExchangeRate?: unknown;
  shippingCostForeign?: unknown;
  shippingCostRial?: unknown;
  remittanceFeeForeign?: unknown;
  remittanceFeeRial?: unknown;
  customsDutyRial?: unknown;
  domesticShippingRial?: unknown;
  additionalCosts?: unknown;
}

export function purchaseRateEntries(fees: PurchaseFees) {
  const currency = fees.currency || "دلار";
  const num = (value: unknown) => Number(value) || 0;
  const orderRate = num(fees.exchangeRate);
  const shipping = resolveShippingTerms(currency, orderRate, fees.shippingCurrency, fees.shippingExchangeRate);
  const rows = new Map<string, { currency: string; signature: string }>();
  const add = (key: string, rowCurrency: string, amount: number, rate = 0, extraRial = 0) => {
    const reference = rowCurrency === RIAL ? currency : rowCurrency;
    const code = Object.hasOwn(marketCodes, reference) ? marketCodes[reference] : undefined;
    if (code && (amount > 0 || extraRial > 0)) {
      rows.set(key, { currency: code, signature: JSON.stringify([code, rowCurrency, amount, rate, extraRial]) });
    }
  };
  add("exchange", currency, orderRate);
  add("remittance", currency, num(fees.remittanceFeeForeign), orderRate, num(fees.remittanceFeeRial));
  add("freight", shipping.currency, num(fees.shippingCostForeign), shipping.rate, num(fees.shippingCostRial));
  add("customs", RIAL, num(fees.customsDutyRial));
  add("domestic", RIAL, num(fees.domesticShippingRial));
  for (const row of readAdditionalPurchaseCosts(fees.additionalCosts)) {
    add(`additional-${row.id}`, row.currency, row.amount, row.rate);
  }
  return rows;
}
