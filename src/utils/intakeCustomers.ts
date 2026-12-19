import type { ERPSettings } from "../types";
import { getContactInfoError } from "./customerValidation";
import { canonicalizeProvince } from "./iranProvinces";
import { isFieldRequired } from "./requiredFields";

export type IntakeCustomerType = "حقوقی" | "حقیقی";

export const intakeCustomerFields = {
  companyName: { label: "نام شرکت", limit: 300, type: "حقوقی" },
  economicCode: { label: "کد اقتصادی", limit: 50, type: "حقوقی" },
  industry: { label: "صنعت فعالیت", limit: 150, type: "حقوقی" },
  keyPerson: { label: "شخص کلیدی", limit: 200, type: "حقوقی" },
  firstName: { label: "نام", limit: 150, type: "حقیقی" },
  lastName: { label: "نام خانوادگی", limit: 150, type: "حقیقی" },
  gender: { label: "جنسیت", limit: 10, type: "حقیقی" },
  position: { label: "سمت", limit: 150, type: "حقیقی" },
  phone: { label: "تلفن ثابت", limit: 50 },
  mobile: { label: "شماره موبایل", limit: 50 },
  email: { label: "ایمیل", limit: 200 },
  province: { label: "استان", limit: 100 },
  address: { label: "آدرس دقیق", limit: 2000 },
} as const;

export type IntakeCustomerField = keyof typeof intakeCustomerFields;
export type IntakeCustomerFields = Partial<Record<IntakeCustomerField, string>>;
export interface IntakeCustomerDraft {
  buyerType?: IntakeCustomerType;
  company?: IntakeCustomerFields;
  person?: IntakeCustomerFields;
  related?: boolean;
}

export type IntakeCustomerChoice = { existingId: string } | { fields: IntakeCustomerFields; customValues?: Record<string, unknown> };
export interface IntakeCustomerRegistration {
  buyerType: IntakeCustomerType;
  buyer: IntakeCustomerChoice;
  related?: IntakeCustomerChoice;
  projectId?: string;
  confirmed: true;
}

export const customerFieldsFor = (type: IntakeCustomerType) => (Object.keys(intakeCustomerFields) as IntakeCustomerField[])
  .filter(key => { const field = intakeCustomerFields[key]; return !("type" in field) || field.type === type; });

export function cleanIntakeCustomerFields(type: IntakeCustomerType, raw: unknown): IntakeCustomerFields {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const fields: IntakeCustomerFields = {};
  for (const key of customerFieldsFor(type)) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) fields[key] = value.trim().slice(0, intakeCustomerFields[key].limit);
  }
  if (fields.province) fields.province = canonicalizeProvince(fields.province) || undefined;
  if (fields.gender && !["مرد", "زن"].includes(fields.gender)) delete fields.gender;
  return fields;
}

export function intakeCustomerName(type: IntakeCustomerType, fields: IntakeCustomerFields) {
  return type === "حقوقی" ? fields.companyName?.trim() || "" : [fields.firstName, fields.lastName].filter(Boolean).join(" ").trim();
}

export function isIntakeCustomerFieldRequired(settings: ERPSettings | undefined, key: IntakeCustomerField) {
  return key === "companyName" || (settings
    ? isFieldRequired(settings, "customers", key)
    : key === "firstName" || key === "lastName");
}

export function intakeCustomerProblems(
  type: IntakeCustomerType, fields: IntakeCustomerFields, customValues: Record<string, unknown>, settings?: ERPSettings,
) {
  const missing = customerFieldsFor(type)
    .filter(key => isIntakeCustomerFieldRequired(settings, key) && !fields[key]?.trim())
    .map(key => String(intakeCustomerFields[key].label));
  if (!intakeCustomerName(type, fields) && missing.length === 0) missing.push("نام مشتری");
  for (const field of settings?.customFields ?? []) {
    if (field.module !== "customers" || !field.required) continue;
    const v = customValues[field.id];
    if (v === undefined || v === null || (typeof v === "string" && !v.trim())) missing.push(field.name);
  }
  const contactProblem = getContactInfoError(fields);
  const emailInvalid = fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email);
  return [
    ...(missing.length ? ["فیلدهای اجباریِ تکمیل‌نشده · " + missing.join("، ")] : []),
    ...(contactProblem ? [contactProblem] : []),
    ...(emailInvalid ? ["نشانی ایمیل معتبر نیست."] : []),
  ];
}
