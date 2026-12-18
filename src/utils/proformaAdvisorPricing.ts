import { sellingFromCost } from "./skuCostPricing";

/** Convert margin on revenue to the markup used by the established ERP calculator. */
export function advisorPriceBeforeTax(cost: number | undefined, margin: number, isRial: boolean, discountPercent = 0): number | null {
  if (cost === undefined || !Number.isFinite(cost) || cost <= 0 ||
    !Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent >= 100 ||
    !Number.isFinite(margin) || margin < 0 || margin >= 100) return null;
  const price = sellingFromCost(cost / (1 - discountPercent / 100), (100 * margin) / (100 - margin), isRial);
  return Number.isFinite(price) && price > 0 && price < 1e17 ? price : null;
}
