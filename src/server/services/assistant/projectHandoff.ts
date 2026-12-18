import { getDb } from "../../db";
import { canSeeCosts, hasPermission, type AuthUser } from "../../auth";
import { dateToJalali } from "../../dates";
import { discountKeepFraction, netUnitPrice } from "../../../utils/inquiryPriceHistory";
import { lineEvidence, type ProjectHandoff } from "../../../utils/agentHandoff";

export async function projectHandoff(projectId: string, user: AuthUser): Promise<ProjectHandoff | null> {
  if (!hasPermission(user, "projects") || !hasPermission(user, "proformas")) return null;
  const db = getDb();
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { items: { select: { id: true, requestKey: true, requirement: true, quantity: true, tagNumber: true } } },
  });
  if (!project) return null;
  const needs = project.items.map(row => ({
    key: row.requestKey ?? row.id, requirement: lineEvidence(row.requirement), quantity: Number(row.quantity),
    tagNumber: row.tagNumber ?? undefined,
  }));
  const quotes = await db.proforma.findMany({
    where: { projectId, isCancelled: false },
    orderBy: { createdAt: "desc" },
    select: { id: true, proformaNumber: true, items: { orderBy: { lineNo: "asc" }, select: {
      id: true, advisorRowKey: true, requestKey: true, productName: true, productCode: true, productId: true,
      variantId: true, tagNumber: true, quantity: true, techSpecs: true, decision: true,
    } } },
  });
  const lines = quotes.flatMap(q => q.items.map(row => {
    const decision = lineEvidence(row.decision);
    return {
      quoteKey: q.id, quoteLineKey: row.advisorRowKey ?? row.id, number: q.proformaNumber,
      requestKey: row.requestKey ?? undefined, name: row.productName, partNumber: decision?.orderCode || row.productCode || undefined,
      productId: row.productId ?? undefined, variantId: row.variantId ?? undefined, tagNumber: row.tagNumber ?? undefined,
      quantity: Number(row.quantity), specs: row.techSpecs ?? "", decision,
    };
  }));
  if (!canSeeCosts(user) || !hasPermission(user, "suppliers")) return { lines, needs, offers: [] };
  const inquiries = await db.supplierInquiry.findMany({
    where: { projectId }, orderBy: [{ isWinner: "desc" }, { creationDate: "desc" }],
    select: { creationDate: true, isWinner: true, supplier: { select: { name: true } },
      discountPercent: true, discountAmount: true, items: true },
  });
  const offers = inquiries.flatMap(inquiry => {
    const prices = inquiry.items.map(row => ({ quantity: Number(row.quantity), currency: row.currency,
      priceForeign: Number(row.priceForeign), priceRial: Number(row.priceRial) }));
    const keep = discountKeepFraction(prices, Number(inquiry.discountPercent), Number(inquiry.discountAmount));
    return inquiry.items.map((row, i) => {
      const net = netUnitPrice(prices[i], keep);
      const foreign = row.currency !== "ریال" && net.unitForeign > 0;
      return {
        id: row.id, requestKey: row.requestKey, quoteKey: row.quoteKey, quoteLineKey: row.quoteLineKey,
        partNumber: row.partNumber, name: row.name, supplier: inquiry.supplier.name, date: dateToJalali(inquiry.creationDate),
        validUntil: row.validUntilJalali, delivery: row.deliveryTime, quantity: Number(row.quantity),
        currency: foreign ? row.currency : "ریال", price: foreign ? net.unitForeign : net.unitRial, winner: inquiry.isWinner,
      };
    }).filter(row => row.price > 0);
  });
  return { lines, needs, offers };
}
