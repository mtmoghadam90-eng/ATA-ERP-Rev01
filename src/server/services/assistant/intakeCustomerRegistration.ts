import { Prisma } from "@prisma/client";
import { cleanIntakeCustomerFields, intakeCustomerName, intakeCustomerProblems, type IntakeCustomerType } from "../../../utils/intakeCustomers";
import { findCustomerDuplicates } from "../../../utils/customerDuplicates";
import { normalizePersianName } from "../../../utils/customerLabel";
import type { Customer } from "../../../types";
import { searchClause, searchVariants } from "../../listing";
import { loadSettings } from "../../settings";
import { getDb } from "../../db";
import type { AuthUser } from "../../auth";
import { afterCommit } from "../../afterCommit";
import { accessibleUpload } from "../uploadAccess";
import { customerCreateData, getCustomer, normalizeMobile, publishCustomerCreated, visibilityClause, type CustomerInput } from "../customerService";

class RegistrationError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const asObject = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};

type Choice = { existingId: string; type: IntakeCustomerType } | { input: CustomerInput };

async function prepareChoice(raw: unknown, type: IntakeCustomerType, user: AuthUser, settings: Awaited<ReturnType<typeof loadSettings>>): Promise<Choice> {
  const source = asObject(raw);
  if (typeof source.existingId === "string" && /^[\w-]{1,36}$/.test(source.existingId)) return { existingId: source.existingId, type };
  const fields = cleanIntakeCustomerFields(type, source.fields);
  const passedCustom = asObject(source.customValues);
  const customValues: Record<string, unknown> = {};
  for (const field of settings?.customFields ?? []) {
    if (field.module !== "customers" || !Object.hasOwn(passedCustom, field.id)) continue;
    const value = passedCustom[field.id];
    switch (field.type) {
      case "file": {
        const file = asObject(value);
        if (typeof file.dataUrl === "string" && await accessibleUpload(file.dataUrl, user)) {
          customValues[field.id] = { name: String(file.name ?? "").slice(0, 255), dataUrl: file.dataUrl };
        }
        break;
      }
      case "boolean": if (typeof value === "boolean") customValues[field.id] = value; break;
      case "number": {
        const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
        if (Number.isFinite(number)) customValues[field.id] = number;
        break;
      }
      case "select": if (typeof value === "string" && field.options?.includes(value)) customValues[field.id] = value; break;
      default: if (typeof value === "string") customValues[field.id] = value.trim().slice(0, 4000);
    }
  }
  const problems = intakeCustomerProblems(type, fields, customValues, settings);
  if (problems.length) throw new RegistrationError(`مشتری ${type} · ${problems.join(" ")}`);
  return { input: { ...fields, customerType: type, companyName: intakeCustomerName(type, fields),
    customValues: JSON.stringify(customValues) } };
}

async function resolveChoice(tx: Prisma.TransactionClient, choice: Choice, user: AuthUser) {
  if ("existingId" in choice) {
    const record = await tx.customer.findFirst({ where: { id: choice.existingId, customerType: choice.type, ...visibilityClause(user) } });
    if (!record) throw new RegistrationError("مشتری انتخاب‌شده در دسترس نیست یا نوع آن با این بخش سازگار نیست.", 404);
    return { record, created: false };
  }
  const { input } = choice;
  const search = searchClause(input.companyName, ["companyName"]);
  const mobileNormalized = normalizeMobile(input.mobile);
  const possible = await tx.customer.findMany({
    where: { customerType: input.customerType, ...visibilityClause(user), OR: [
      ...(search?.OR ?? []),
      ...(input.lastName ? searchClause(input.lastName, ["lastName"])?.OR ?? [] : []),
      ...(mobileNormalized ? [{ mobileNormalized }] : []),
      ...(input.email ? [{ email: input.email }] : []),
      ...(input.economicCode ? [{ economicCode: { in: searchVariants(input.economicCode) } }] : []),
    ] },
    select: { id: true, companyName: true, firstName: true, lastName: true, customerType: true,
      phone: true, mobile: true, email: true, province: true, economicCode: true },
  });
  const name = normalizePersianName(input.companyName);
  const { customValues: _customValues, ...candidate } = input;
  if (possible.some(candidate => normalizePersianName(candidate.companyName) === name) ||
      findCustomerDuplicates(candidate as Partial<Customer>, possible as unknown as Customer[]).length) {
    throw new RegistrationError(`برای «${input.companyName}» یک مشتری ${input.customerType} مشابه در فهرست هست. از «انتخاب موجود» استفاده کنید. برای مشتری واقعاً متفاوت، فرم دستی جزئیات تشخیص تکرار را نشان می‌دهد.`, 409);
  }
  return { record: await tx.customer.create({ data: customerCreateData(input, user) }), created: true };
}

export async function registerIntakeCustomers(raw: unknown, user: AuthUser, today: string) {
  try {
    const source = asObject(raw);
    if (source.confirmed !== true) throw new RegistrationError("ثبت مشتری به تأیید کاربر نیاز دارد.");
    const { buyerType } = source;
    if (buyerType !== "حقوقی" && buyerType !== "حقیقی") throw new RegistrationError("نوع مشتری پروژه را مشخص کنید.");
    const settings = await loadSettings();
    const buyer = await prepareChoice(source.buyer, buyerType, user, settings);
    const related = source.related !== undefined
      ? await prepareChoice(source.related, buyerType === "حقوقی" ? "حقیقی" : "حقوقی", user, settings) : undefined;
    const { savedBuyer, savedRelated } = await getDb().$transaction(async tx => {
      const savedBuyer = await resolveChoice(tx, buyer, user);
      const savedRelated = related ? await resolveChoice(tx, related, user) : undefined;
      if (savedRelated) {
        const first = savedBuyer.record.id;
        const second = savedRelated.record.id;
        for (const [fromId, toId] of [[first, second], [second, first]]) {
          const pair = { fromId, toId };
          await tx.customerLink.upsert({ where: { fromId_toId: pair }, create: pair, update: {} });
        }
      }
      return { savedBuyer, savedRelated };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    for (const saved of [savedBuyer, savedRelated]) {
      if (saved?.created) await afterCommit("project intake customer created", () => publishCustomerCreated(saved.record, user, today));
    }
    const [customer, relatedCustomer] = await Promise.all([
      getCustomer(savedBuyer.record.id, user), savedRelated ? getCustomer(savedRelated.record.id, user) : undefined,
    ]);
    return { customer, relatedCustomer };
  } catch (err) {
    if (err instanceof RegistrationError) return { error: err.message, status: err.status };
    if (err instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(err.code)) {
      return { error: "فهرست مشتریان هم‌زمان تغییر کرد. جست‌وجو را دوباره انجام دهید و نتیجه را تأیید کنید.", status: 409 };
    }
    throw err;
  }
}
