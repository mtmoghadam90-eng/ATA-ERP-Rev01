import { suggestionSpecText, type NormalizedSuggestion } from "./advisorSuggestion";
import { filledDeviationEntries, MAX_DEVIATIONS_PER_LINE, type DeviationFields } from "./deviations";

type QuoteRow = DeviationFields & {
  productId?: string | null;
  variantId?: string | null;
  productCode?: string | null;
  productName: string;
  decision?: import("./agentHandoff").LineEvidence;
};

export function advisorTechnicalPatch(row: QuoteRow, proposal: NormalizedSuggestion & { productCode?: string }) {
  const linked = !!row.productId;
  if (linked && (row.productId !== proposal.productId || (row.variantId || "") !== (proposal.variantId || ""))) {
    return { error: "این پیشنهاد به کالا یا مدل دیگری مربوط است. آن را در ردیف تازه وارد کنید یا ابتدا کالای ردیف را تغییر دهید." } as const;
  }
  const code = proposal.orderCode || proposal.sku || proposal.productCode;
  const technicalText = suggestionSpecText(proposal);
  if (!technicalText && !code && !proposal.deviations?.length && !proposal.tagNumber && proposal.quantity === undefined) {
    return { error: "این پیشنهاد اطلاعات قابل انتقال به ردیف ندارد." } as const;
  }
  const deviations = filledDeviationEntries(row);
  const known = new Set(deviations.map(entry => JSON.stringify(entry)));
  for (const entry of proposal.deviations ?? []) {
    const key = JSON.stringify(entry);
    if (known.has(key)) continue;
    deviations.push(entry);
    known.add(key);
  }
  if (deviations.length > MAX_DEVIATIONS_PER_LINE) {
    return { error: "ظرفیت مغایرت‌های این ردیف تکمیل شده است." } as const;
  }
  const changedIdentity = linked ? !!proposal.orderCode && !!row.decision?.orderCode && proposal.orderCode !== row.decision.orderCode
    : !!code && code !== row.productCode;
  return { patch: {
    ...(technicalText || proposal.orderCode || changedIdentity ? {
      decision: { specs: technicalText, orderCode: proposal.orderCode, issues: proposal.issues ?? [], sources: proposal.sources ?? [] },
    } : {}),
    ...(!linked && code ? { productCode: code, productName: proposal.productName } : {}),
    ...(technicalText || (linked && proposal.orderCode)
      ? { techSpecs: [linked && proposal.orderCode ? `Order code: ${proposal.orderCode}` : "", technicalText].filter(Boolean).join("\n") }
      : {}),
    ...(proposal.tagNumber ? { tagNumber: proposal.tagNumber } : {}),
    ...(proposal.quantity !== undefined ? { quantity: proposal.quantity } : {}),
    ...(deviations.length ? { deviation: true, deviations } : {}),
    ...(changedIdentity ? { unitPriceRIYAL: 0, unitCost: null, costSource: null, costCurrency: null, priceCalc: null } : {}),
  } };
}

/** Review suggestions only. Unknown labels and different units are never auto-applied. */
export function unrecordedDifferences(request: string, offer: string, recorded: ReturnType<typeof filledDeviationEntries>) {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const fields = (s: string) => s.split(/\r?\n/).flatMap(line => {
    const match = line.match(/^\s*([^:<>\n]{1,80}):\s*(.{1,500})$/);
    return match ? [{ label: match[1].trim(), value: match[2].trim() }] : [];
  });
  const offered = fields(offer);
  const requested = fields(request);
  const same = (s: string | null, label: string, value: string) =>
    !!s && (norm(s) === norm(value) || norm(s) === norm(label + ": " + value));
  return requested.flatMap(({ label, value }) => {
    const matches = offered.filter(entry => norm(entry.label) === norm(label));
    if (matches.length !== 1 || requested.filter(entry => norm(entry.label) === norm(label)).length !== 1) return [];
    const other = matches[0].value;
    if (norm(value) === norm(other) || recorded.some(entry => same(entry.requested, label, value) && same(entry.offered, label, other))) return [];
    return [{ requested: label + ": " + value, offered: label + ": " + other, reference: null, remark: null }];
  });
}
