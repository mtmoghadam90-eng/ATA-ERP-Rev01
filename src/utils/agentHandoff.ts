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
  for (let index = haystack.indexOf(needle); index >= 0; index = haystack.indexOf(needle, index + 1)) {
    if (!/[A-Z0-9_-]/.test(haystack[index - 1] ?? "") && !/[A-Z0-9_-]/.test(haystack[index + needle.length] ?? "")) return true;
  }
  return false;
}

// Allow made-to-order codes only when the catalogue also contains each
// option and its supporting quotation. Compatibility still needs human review.
export function orderTableEvidence(code: string, raw: unknown, text: string, file: string): AdvisorSource[] | undefined {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 20) return;
  const normalize = (s: string) => comparableCode(s).replace(/\s+/g, " ");
  const source = normalize(text);
  const evidence: AdvisorSource[] = [];
  let assembled = "";
  for (const part of raw) {
    if (typeof part?.code !== "string" || typeof part.quote !== "string" || typeof part.location !== "string") return;
    const token = comparableCode(part.code);
    const quote = normalize(part.quote);
    const location = part.location.trim();
    if (!/^[A-Z0-9][A-Z0-9._/-]*$/.test(token) || !location || location.length > 120 ||
        quote.length < token.length + 3 || quote.length > 240 || !catalogueContains(token, quote) || !source.includes(quote)) return;
    if (assembled && !["", "-", "/", "."].includes(part.separator)) return;
    assembled += (assembled ? part.separator : "") + token;
    evidence.push({ field: "گزینه " + token, location, file });
  }
  if (assembled === comparableCode(code)) return evidence;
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
  needs: { key: string; requirement?: LineEvidence; quantity: number; tagNumber?: string }[];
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
