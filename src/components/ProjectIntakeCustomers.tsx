import { useEffect, useRef, useState } from "react";
import { assistantApi } from "../api/assistant";
import type { CustomerRow } from "../api/customers";
import { useEntitySearch } from "../api/useEntitySearch";
import type { Customer, ERPSettings } from "../types";
import { buildCustomerOptions } from "../utils/customerLabel";
import {
  customerFieldsFor, intakeCustomerFields, intakeCustomerName, intakeCustomerProblems, isIntakeCustomerFieldRequired,
  type IntakeCustomerChoice, type IntakeCustomerDraft, type IntakeCustomerFields, type IntakeCustomerType,
} from "../utils/intakeCustomers";
import { IRAN_PROVINCES } from "../utils/iranProvinces";
import CustomFieldsForm from "./CustomFieldsForm";

const inputClass = "w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5";
type Editor = { fields: IntakeCustomerFields; customValues: Record<string, unknown>; existingId?: string };

function CustomerCard({ type, title, value, onChange, settings, locked, showErrors }: {
  type: IntakeCustomerType; title: string; value: Editor; onChange: (value: Editor) => void;
  settings: ERPSettings; locked?: CustomerRow; showErrors: boolean;
}) {
  const search = useEntitySearch<CustomerRow>({
    path: "/api/customers", getLabel: row => row.companyName, params: { customerType: type },
    selectedId: value.existingId, enabled: !locked,
  });
  const { setTerm } = search;
  useEffect(() => { setTerm(intakeCustomerName(type, value.fields)); }, [type, setTerm]);
  const problems = intakeCustomerProblems(type, value.fields, value.customValues, settings);
  return <section className="space-y-2 rounded-lg border border-slate-200 p-2">
    <h4 className="font-bold">{title}</h4>
    {locked ? <p>{locked.companyName}</p> : <>
      <input className={inputClass} aria-label={`جستجوی مشتری ${type}`} placeholder="جستجو در مشتریان موجود"
        value={search.term} onChange={e => setTerm(e.target.value)}/>
      <select aria-label={`انتخاب مشتری ${type} موجود`} className={inputClass} value={value.existingId ?? ""}
        onChange={e => onChange({ ...value, existingId: e.target.value || undefined })}>
        <option value="">{search.loading ? "در حال جستجو…" : "انتخاب موجود یا ثبت اطلاعات جدید"}</option>
        {buildCustomerOptions(search.matches.filter(row => row.customerType === type) as unknown as Customer[]).map(option =>
          <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {search.error && <p className="text-amber-800">{search.error}</p>}
      {!value.existingId && <>
        {showErrors && problems.length > 0 && <ul className="space-y-1 rounded bg-amber-50 p-2 text-amber-900">
          {problems.map(problem => <li key={problem}>{problem}</li>)}
        </ul>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {customerFieldsFor(type).map(key => {
            const { label, limit } = intakeCustomerFields[key];
            const change = (text: string) => onChange({ ...value, fields: { ...value.fields, [key]: text } });
            const options = key === "province" ? IRAN_PROVINCES : key === "gender" ? ["مرد", "زن"] : undefined;
            return <label key={key} className={key === "address" ? "sm:col-span-2" : undefined}>
              {label}{isIntakeCustomerFieldRequired(settings, key) && <span className="text-rose-700"> *</span>}
              {options ? <select className={inputClass} value={value.fields[key] ?? ""} onChange={e => change(e.target.value)}>
                <option value="">انتخاب کنید</option>
                {options.map(option => <option key={option}>{option}</option>)}
              </select> : <input className={inputClass} maxLength={limit} value={value.fields[key] ?? ""}
                dir={["phone", "mobile", "email", "economicCode"].includes(key) ? "ltr" : "auto"} onChange={e => change(e.target.value)}/>}
            </label>;
          })}
        </div>
        <CustomFieldsForm module="customers" customFields={settings.customFields ?? []} customValues={value.customValues}
          onChange={values => onChange({ ...value, customValues: values })}/>
      </>}
    </>}
  </section>;
}

export default function ProjectIntakeCustomers({ draft, nameHint, settings, projectId, buyer, lockedBuyer, onSaved, onManual }: {
  draft?: IntakeCustomerDraft; nameHint: string; settings: ERPSettings; projectId?: string;
  buyer?: CustomerRow; lockedBuyer?: CustomerRow;
  onSaved: (customer: CustomerRow, related?: CustomerRow) => void;
  onManual: (type?: IntakeCustomerType) => void;
}) {
  const existing = lockedBuyer ?? buyer;
  const knownType = existing?.customerType === "حقوقی" || existing?.customerType === "حقیقی" ? existing.customerType : undefined;
  const [type, setType] = useState<IntakeCustomerType | "">(knownType ?? draft?.buyerType ?? "");
  const seed = (kind: IntakeCustomerType, fields: IntakeCustomerFields = {}): Editor => ({
    fields, customValues: {}, existingId: knownType === kind ? existing?.id : undefined,
  });
  const [company, setCompany] = useState(() => seed("حقوقی", draft?.company));
  const [person, setPerson] = useState(() => seed("حقیقی", draft?.person));
  const [withRelated, setWithRelated] = useState(!!draft?.related);
  const [show, setShow] = useState(false);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    if (!buyer || !knownType || lockedBuyer) return;
    setType(knownType);
    (knownType === "حقوقی" ? setCompany : setPerson)(value => ({ ...value, existingId: buyer.id }));
  }, [buyer?.id, knownType, lockedBuyer?.id]);
  const buyerType = lockedBuyer ? knownType : type;
  const link = !!buyerType && withRelated;
  const relatedType = buyerType === "حقوقی" ? "حقیقی" : "حقوقی";
  const primary = buyerType === "حقوقی" ? company : person;
  const secondary = buyerType === "حقوقی" ? person : company;
  const problems = (kind: IntakeCustomerType, editor: Editor) => editor.existingId ? [] :
    intakeCustomerProblems(kind, editor.fields, editor.customValues, settings);
  const ready = !!buyerType && (!!lockedBuyer || !problems(buyerType, primary).length) && (!link || !problems(relatedType, secondary).length);
  const choice = (editor: Editor): IntakeCustomerChoice => editor.existingId
    ? { existingId: editor.existingId } : { fields: editor.fields, customValues: editor.customValues };
  const submit = async () => {
    if (!buyerType || !ready || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const outcome = await assistantApi.registerIntakeCustomers({
        buyerType, buyer: lockedBuyer ? { existingId: lockedBuyer.id } : choice(primary),
        related: link ? choice(secondary) : undefined, projectId, confirmed: true,
      });
      setSaved(outcome.relatedCustomer ? `ارتباط «${outcome.customer.companyName}» و «${outcome.relatedCustomer.companyName}» ثبت شد.` :
        `«${outcome.customer.companyName}» برای پروژه انتخاب شد.`);
      onSaved(outcome.customer, outcome.relatedCustomer ?? undefined);
      setShow(false);
    } catch (err) { setError(err instanceof Error ? err.message : "ثبت مشتری ممکن نشد."); }
    finally { pending.current = false; setBusy(false); }
  };
  const btn = "rounded-lg border border-indigo-200 px-2 py-1 font-semibold text-indigo-800 disabled:opacity-50";
  return <div className="space-y-2">
    {saved && <p role="status" className="text-emerald-800">{saved}</p>}
    {!saved && <div className="flex flex-wrap gap-2">
      <button type="button" className={btn} onClick={() => setShow(value => !value)} disabled={busy}>
        {show ? "بستن فرم بازبینی" : lockedBuyer ? "بازبینی و ثبت مشتری مرتبط" : "بازبینی و ثبت مشتری با ایجنت"}
      </button>
      <button type="button" className={btn} onClick={() => onManual(lockedBuyer ? relatedType : buyerType || undefined)} disabled={busy}>
        ایجاد دستی در فرم پروژه
      </button>
    </div>}
    {show && <fieldset disabled={busy} className="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/40 p-2">
      {!lockedBuyer && <label className="block">نوع مشتری پروژه
        <select className={inputClass} value={type} onChange={e => {
          const next = e.target.value as IntakeCustomerType | "";
          setType(next);
          if (next === "حقوقی" && !company.fields.companyName && nameHint && !draft?.person) {
            setCompany({ ...company, fields: { ...company.fields, companyName: nameHint } });
          }
          setError("");
        }}>
          <option value="">نوع را مشخص کنید</option><option>حقوقی</option><option>حقیقی</option>
        </select>
      </label>}
      {buyerType && <>
        <CustomerCard key={buyerType} type={buyerType} title={buyerType === "حقوقی" ? "شرکت خریدار (حقوقی)" : "مشتری حقیقی"}
          value={primary} onChange={buyerType === "حقوقی" ? setCompany : setPerson} settings={settings} locked={lockedBuyer} showErrors/>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={withRelated} onChange={e => setWithRelated(e.target.checked)}/>
          {buyerType === "حقوقی" ? "شخص حقیقیِ مرتبط با شرکت اضافه شود." : "شرکتِ مرتبط با این شخص اضافه شود."}
        </label>
      </>}
      {link && <CustomerCard key={relatedType} type={relatedType}
        title={relatedType === "حقیقی" ? "شخص حقیقیِ مرتبط با شرکت" : "شرکتِ مرتبط با این شخص"}
        value={secondary} onChange={relatedType === "حقیقی" ? setPerson : setCompany} settings={settings} showErrors/>}
      {error && <p role="alert" className="text-rose-800">{error}</p>}
      <button type="button" className={btn} disabled={!ready || (!!lockedBuyer && !link)} onClick={() => void submit()}>
        {busy ? "در حال ثبت…" : link ? "تأیید و ثبت ارتباط شرکت و شخص" : "تأیید و ثبت مشتری"}
      </button>
    </fieldset>}
  </div>;
}
