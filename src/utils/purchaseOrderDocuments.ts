import { MAX_SUPPLIER_DOCUMENTS, parseSupplierDocuments, type SupplierDocument } from "./supplierDocuments";

export type PurchaseOrderDocument = SupplierDocument;
export const PURCHASE_ORDER_DOCUMENT_FOLDER = "purchase-order-docs";
export const MAX_PURCHASE_ORDER_DOCUMENTS = MAX_SUPPLIER_DOCUMENTS;
export const PURCHASE_ORDER_DOCUMENT_LABELS = [
  "پکینگ لیست", "بارنامه", "رسید حواله", "فاکتور تجاری", "گواهی مبدأ", "مدارک ترخیص", "بیمه‌نامه",
] as const;

export function isPurchaseOrderDocumentUrl(url: string): boolean {
  const prefix = `/uploads/${PURCHASE_ORDER_DOCUMENT_FOLDER}/`;
  return url.startsWith(prefix) && /^[a-z0-9-]+(?:\.[a-z0-9]+)?$/i.test(url.slice(prefix.length));
}

export function parsePurchaseOrderDocuments(input: unknown): PurchaseOrderDocument[] {
  return parseSupplierDocuments(input).filter(doc => isPurchaseOrderDocumentUrl(doc.url));
}

export function purchaseOrderDocumentsValid(input: unknown): boolean {
  if (!Array.isArray(input) || input.length > MAX_PURCHASE_ORDER_DOCUMENTS) return false;
  if (input.some(doc => typeof doc?.url !== "string" || typeof doc?.description !== "string")) return false;
  const documents = parsePurchaseOrderDocuments(input);
  return documents.length === input.length && documents.every(doc => !!doc.description);
}
