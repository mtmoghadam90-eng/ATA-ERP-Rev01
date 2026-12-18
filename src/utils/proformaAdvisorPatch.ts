import { suggestionSpecText, type NormalizedSuggestion } from "./advisorSuggestion";
import { filledDeviationEntries, MAX_DEVIATIONS_PER_LINE, type DeviationFields } from "./deviations";

type QuoteRow = DeviationFields & {
  productId?: string | null;
  variantId?: string | null;
  productCode?: string | null;
  productName: string;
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
  const changedIdentity = !linked && !!code && code !== row.productCode;
  return { patch: {
    decision: { specs: technicalText, orderCode: proposal.orderCode, issues: proposal.issues ?? [], sources: proposal.sources ?? [] },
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
