import type { AssistantDocumentState } from "./assistantDocumentMemory";
import type { IntakeCustomerDraft } from "./intakeCustomers";

export interface IntakeHistory { revision: number; messages: IntakeMessage[] }

export interface RequestedEquipment {
  requestKey?: string;
  requirement?: import("./agentHandoff").LineEvidence;
  category: string;
  equipmentType: string;
  proposedCategory?: string;
  proposedEquipmentType?: string;
  size: string;
  tagNumber: string;
  quantity: number | null;
}

export interface ProjectDraft {
  name: string;
  customerName: string;
  customerDetails?: IntakeCustomerDraft;
  customerInquiryNumber: string;
  description: string;
  items: RequestedEquipment[];
}

export interface IntakeMessage {
  question: string;
  reply: string;
}

export type IntakeAnswer = AssistantDocumentState & ({ ok: true; reply: string; draft: ProjectDraft } | { ok: false; error: string });

export const defaultEquipmentTypes = [
  'فلومتر کوریولیس', 'فلومتر التراسونیک', 'فلومتر الکترومغناطیسی', 'فلومتر توربینی',
  'ترانسمیتر فشار', 'ترانسمیتر اختلاف فشار', 'ترانسمیتر دما', 'ترانسمیتر سطح (راداری)',
  'ترانسمیتر سطح (التراسونیک)', 'سوئیچ سطح', 'گیج فشار', 'گیج دما',
  'شیر کنترل (کنترل ولو)', 'شیر اطمینان (سیفتی ولو)',
];
