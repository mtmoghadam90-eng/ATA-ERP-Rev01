import type { Prisma } from "@prisma/client";
import { dateToJalali, normalizeJalali } from "./dates";
import { getWonItems, notTechnical } from "./proformaStatus";

interface Line {
  productId: string | null;
  variantId: string | null;
  unit: string | null;
  quantity: unknown;
}

function lineKey(line: Line, name: string) {
  const identity = line.productId ? [line.productId, line.variantId] : [name.trim().toLowerCase()];
  return JSON.stringify([identity, line.unit?.trim().toLowerCase() || "عدد"]);
}

function deliveryDate(row: { actualDeliveryDate: Date | null; actualDeliveryDateJalali: string | null }) {
  return dateToJalali(row.actualDeliveryDate) ?? normalizeJalali(row.actualDeliveryDateJalali);
}

type AwardedLine = Line & { name: string; proformaId?: string | null };
type DeliveredLine = AwardedLine & { date: string | null };

interface OpenQuantity {
  total: number;
  byProforma: Map<string, number>;
}

/** Date on which recorded receipts first covered every awarded item. */
export function fullyDeliveredOn(awarded: readonly AwardedLine[], shipments: readonly DeliveredLine[]): string | null {
  const remaining = new Map<string, OpenQuantity>();
  for (const line of awarded) {
    const quantity = Number(line.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    const key = lineKey(line, line.name);
    const owed = remaining.get(key) ?? { total: 0, byProforma: new Map<string, number>() };
    owed.total += quantity;
    if (line.proformaId) {
      owed.byProforma.set(line.proformaId, (owed.byProforma.get(line.proformaId) ?? 0) + quantity);
    }
    remaining.set(key, owed);
  }
  if (remaining.size === 0) return null;

  const delivered = shipments.filter((line): line is DeliveredLine & { date: string } => !!line.date);
  delivered.sort((a, b) => a.date.localeCompare(b.date));
  for (const line of delivered) {
    const key = lineKey(line, line.name);
    const owed = remaining.get(key);
    const quantity = Number(line.quantity);
    if (!owed || !Number.isFinite(quantity) || quantity <= 0) continue;
    if (line.proformaId) {
      // An over-delivery against one quotation cannot settle another one.
      const quoteOwed = owed.byProforma.get(line.proformaId) ?? 0;
      const received = Math.min(quoteOwed, quantity);
      owed.byProforma.set(line.proformaId, quoteOwed - received);
      owed.total -= received;
    } else {
      owed.total -= quantity;
    }
    if (owed.total <= 1e-8) remaining.delete(key);
    if (remaining.size === 0) return line.date;
  }
  return null;
}

export async function projectDeliveredOn(tx: Prisma.TransactionClient, projectId: string | null | undefined) {
  if (!projectId) return null;
  const quotations = await tx.proforma.findMany({
    where: { projectId, ...notTechnical() },
    select: {
      id: true, status: true, isCancelled: true,
      items: {
        select: { productId: true, variantId: true, unit: true, productName: true, quantity: true, status: true },
      },
    },
  });
  const awarded = quotations.flatMap((quotation) =>
    getWonItems(quotation, true).map((line) => ({ ...line, name: line.productName, proformaId: quotation.id })));
  if (awarded.length === 0) return null;

  const shipments = await tx.packagingDelivery.findMany({
    where: { projectId },
    select: {
      proformaId: true, actualDeliveryDate: true, actualDeliveryDateJalali: true,
      items: {
        select: {
          productId: true, variantId: true, unit: true, itemOrDocName: true, quantity: true,
          actualDeliveryDate: true, actualDeliveryDateJalali: true,
        },
      },
    },
  });
  return fullyDeliveredOn(awarded, shipments.flatMap((shipment) => {
    const header = deliveryDate(shipment);
    return shipment.items.map((line) => ({
      ...line, name: line.itemOrDocName, proformaId: shipment.proformaId, date: header ?? deliveryDate(line),
    }));
  }));
}
