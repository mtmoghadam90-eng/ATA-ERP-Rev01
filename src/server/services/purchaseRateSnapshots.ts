import type { Prisma } from "@prisma/client";
import { purchaseRateEntries, readPurchaseRateSnapshots, type PurchaseRateSnapshot } from "../../utils/purchaseOrderFees";

export async function capturePurchaseRateSnapshots(
  tx: Prisma.TransactionClient,
  fees: Parameters<typeof purchaseRateEntries>[0],
  previous?: Parameters<typeof purchaseRateEntries>[0] & { marketRateSnapshots?: unknown },
): Promise<string | null> {
  const entries = purchaseRateEntries(fees);
  const before = previous ? purchaseRateEntries(previous) : new Map();
  const snapshots = readPurchaseRateSnapshots(previous?.marketRateSnapshots);
  const changed = [...entries].filter(([key, entry]) => before.get(key)?.signature !== entry.signature);
  const currencies = [...new Set(changed.map(([, entry]) => entry.currency))];
  const rates = currencies.length ? await tx.exchangeRate.findMany({ where: { currency: { in: currencies } } }) : [];
  const byCurrency = new Map(rates.map(rate => [rate.currency, rate]));
  const now = new Date().toISOString();
  const result: Record<string, PurchaseRateSnapshot> = {};
  for (const [key, entry] of entries) {
    if (before.get(key)?.signature === entry.signature) {
      if (snapshots[key]) result[key] = snapshots[key];
      continue;
    }
    const quote = byCurrency.get(entry.currency);
    if (!quote || Number(quote.rateToRial) <= 0) continue;
    result[key] = {
      ...entry, rate: Number(quote.rateToRial), source: quote.source,
      quotedAt: quote.lastUpdated.toISOString(), recordedAt: now,
    };
  }
  return Object.keys(result).length ? JSON.stringify(result) : null;
}
