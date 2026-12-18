import type { AdvisorSource } from "./advisorSuggestion";

import { toLatinDigits } from "./numberInput";

export function referencedLine(question: string): number | undefined {
  const words = ["اول", "دوم", "سوم", "چهارم", "پنجم", "ششم", "هفتم", "هشتم", "نهم", "دهم"];
  const normalized = toLatinDigits(question).replace(/ي/g, "ی").replace(/ک|ك/g, "ک");
  const match = normalized.match(/(?:ردیف|سطر|آیتم|قلم)\s*(?:شماره\s*)?(\d+|اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم)(?![\p{L}\d])/u);
  if (!match) return;
  return /^\d+$/.test(match[1]) ? Number(match[1]) : words.indexOf(match[1]) + 1;
}

export function offerMatches(row: { key: string; requestKey?: string; code?: string }, offer: SupplierOffer, quoteId?: string) {
  if (offer.quoteKey || offer.quoteLineKey) return !!quoteId && offer.quoteKey === quoteId && offer.quoteLineKey === row.key;
  return !!row.requestKey && row.requestKey === offer.requestKey;
}

export function comparableCode(value?: string | null) {
  return value?.trim().toUpperCase().replace(/[‐‑–—]/g, "-") || "";
}

export function catalogueContains(code: string, text: string) {
  const needle = comparableCode(code);
  if (!needle) return false;
  const haystack = comparableCode(text);
  const index = haystack.indexOf(needle);
  if (index < 0) return false;
  return !/[A-Z0-9_-]/.test(haystack[index - 1] ?? "") && !/[A-Z0-9_-]/.test(haystack[index + needle.length] ?? "");
}

export interface ApprovedLine {
  quoteKey: string;
  quoteLineKey: string;
  number: string;
  requestKey?: string;
  name: string;
  productId?: string;
  variantId?: string;
  partNumber?: string;
  tagNumber?: string;
  quantity: number;
  specs: string;
  decision?: LineEvidence;
}

export interface SupplierOffer {
  id: string;
  requestKey: string | null;
  quoteKey: string | null;
  quoteLineKey: string | null;
  partNumber: string | null;
  supplier: string;
  name: string;
  date: string | null;
  validUntil: string | null;
  delivery: string | null;
  currency: string;
  price: number;
  quantity: number;
  winner: boolean;
}

export interface ProjectHandoff {
  lines: ApprovedLine[];
  offers: SupplierOffer[];
  needs: { key: string; requirement?: LineEvidence; quantity: number }[];
}

export interface LineEvidence {
  specs: string;
  issues: string[];
  sources: AdvisorSource[];
  orderCode?: string;
}

export function lineEvidence(raw: unknown): LineEvidence | undefined {
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return; }
  }
  if (!raw || typeof raw !== "object") return;
  const data = raw as Partial<LineEvidence>;
  const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
  const specs = clean(data.specs, 6000);
  const orderCode = clean(data.orderCode, 60) || undefined;
  const issues = Array.isArray(data.issues) ? data.issues.slice(0, 24).map(v => clean(v, 300)).filter(Boolean) : [];
  const sources = Array.isArray(data.sources) ? data.sources.slice(0, 40).map(v => ({
    field: clean(v?.field, 100), file: clean(v?.file, 255), location: clean(v?.location, 160),
  })).filter(v => v.field && v.file && v.location) : [];
  if (specs || issues.length || sources.length || orderCode) return { specs, orderCode, issues, sources };
}
