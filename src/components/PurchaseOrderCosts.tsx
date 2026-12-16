import type { ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import NumberField from "./NumberField";
import { resolveShippingTerms, RIAL } from "../utils/purchaseOrderCost";
import { additionalCostRial, purchaseRateEntries, type AdditionalPurchaseCost } from "../utils/purchaseOrderFees";
import type { ExchangeRate, PurchaseOrder } from "../types";
import { formatMoney } from "../numUtils";

type CostFields = Pick<PurchaseOrder, "currency" | "exchangeRate" | "shippingCurrency" | "shippingExchangeRate"
  | "shippingCostForeign" | "shippingCostRIYAL" | "remittanceFeeForeign" | "remittanceFeeRIYAL" | "customsDutyRIYAL"
  | "domesticShippingRial" | "additionalCosts">;
interface Props {
  value: CostFields;
  previous?: PurchaseOrder | null;
  rates: ExchangeRate[];
  currencies: string[];
  goods: number;
  totalRial: number;
  totalForeign: number;
  rateRequired: boolean;
  rateLabel: ReactNode;
  shippingError: string | null;
  onChange: (patch: Partial<CostFields>) => void;
}

const input = "w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-800";
const sourceName = (source?: string | null) => source === "TGJU" ? "TGJU"
  : source === "ALANCHAND" ? "الان‌چند" : source === "MANUAL" ? "نرخ دستی تنظیمات" : "آخرین نرخ سامانه";
const stamp = (time: string) => new Date(time).toLocaleString("fa-IR", { timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "short" });

function Numeric({ value, label, set, required, disabled, placeholder, id }: {
  value: number; label: string; set: (value: number) => void; required?: boolean; disabled?: boolean; placeholder?: string; id?: string;
}) {
  return <NumberField grouped id={id} aria-label={label} title={label} min={0} value={value || null}
    className={input + " text-left"} onChange={set} onClear={() => set(0)} required={required}
    disabled={disabled} placeholder={placeholder ?? "۰"} />;
}

const columns = "lg:grid-cols-[minmax(7rem,1.05fr)_minmax(6rem,.9fr)_minmax(4.5rem,.58fr)_minmax(7rem,1.1fr)_minmax(9rem,1.3fr)_minmax(7rem,.95fr)]";

function CostRow({ title, amount, currency, rate, market, total }: {
  title: ReactNode; amount: ReactNode; currency: ReactNode; rate: ReactNode; market: ReactNode; total: number;
}) {
  return <div className={`grid grid-cols-2 items-center gap-x-3 gap-y-2 border-t border-slate-200 px-3 py-3 first:border-0 sm:grid-cols-3 ${columns}`}>
    <div className="col-span-2 min-w-0 font-bold text-slate-700 sm:col-span-3 lg:col-span-1">{title}</div>
    <div className="min-w-0"><span className="block text-[10px] text-slate-500 lg:hidden">مبلغ</span>{amount}</div>
    <div className="min-w-0"><span className="block text-[10px] text-slate-500 lg:hidden">ارز</span>{currency}</div>
    <div className="min-w-0"><span className="block text-[10px] text-slate-500 lg:hidden">نرخ تسعیر واقعی</span>{rate}</div>
    <div className="min-w-0"><span className="block text-[10px] text-slate-500 lg:hidden">نرخ آزاد هنگام ثبت</span>{market}</div>
    <div className="min-w-0 text-xs font-bold text-sky-900"><span className="block text-[10px] font-normal text-slate-500 lg:hidden">معادل ریالی</span><bdi>{formatMoney(total)}</bdi> ریال</div>
  </div>;
}

function Columns({ name }: { name: string }) {
  return <div className={`hidden gap-3 rounded-t-xl bg-slate-100 px-3 py-2 text-[11px] font-semibold text-slate-600 lg:grid ${columns}`}>
    {[name, "مبلغ", "ارز", "نرخ تسعیر واقعی", "نرخ آزاد هنگام ثبت", "معادل ریالی"].map(label => <span key={label}>{label}</span>)}
  </div>;
}

export default function PurchaseOrderCosts({
  value, previous, rates, currencies, goods, totalRial, totalForeign, rateRequired, rateLabel, shippingError, onChange,
}: Props) {
  const orderRate = value.currency === RIAL ? 1 : value.exchangeRate;
  const shipping = resolveShippingTerms(value.currency, orderRate, value.shippingCurrency, value.shippingExchangeRate);
  const additional = value.additionalCosts ?? [];
  const entries = purchaseRateEntries(valueToEntries(value));
  const before = previous ? purchaseRateEntries(valueToEntries(previous)) : undefined;
  const actualMarket = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return <span className="text-slate-400">—</span>;
    const saved = previous?.marketRateSnapshots?.[key];
    const unchanged = before?.get(key)?.signature === entry.signature;
    const current = rates.find(rate => rate.currency === entry.currency);
    if (unchanged && !saved) return <span className="text-xs text-slate-500">ثبت نشده</span>;
    const rate = unchanged ? saved?.rate : current?.rateToRIYAL;
    if (!rate) return <span className="text-xs text-slate-500">نرخ در دسترس نیست</span>;
    const source = unchanged ? saved?.source : current?.source;
    const recorded = unchanged ? saved?.recordedAt : undefined;
    const currencyLabel = rates.find(item => item.currency === entry.currency)?.name ?? entry.currency;
    return <div title={unchanged && saved ? `زمان دریافت نرخ: ${stamp(saved.quotedAt)}` : undefined} className="rounded-lg border border-sky-100 bg-sky-50 px-2 py-1.5 text-[11px] text-sky-900">
      <bdi className="font-bold">{formatMoney(rate)}</bdi> ریال / {currencyLabel}
      <span className="block text-[10px] text-slate-600">{sourceName(source)} · {recorded ? <bdi>{stamp(recorded)}</bdi> : "ثبت هنگام ذخیره"}</span>
    </div>;
  };
  const currencySelect = (label: string, current: string, update: (value: string) => void, id?: string) =>
    <select id={id} aria-label={label} value={current} onChange={event => update(event.target.value)} className={input}>
      {[...new Set([current, ...currencies, RIAL])].filter(Boolean).map(option => <option key={option} value={option}>{option}</option>)}
    </select>;
  const rateFor = (currency: string) => {
    const entry = purchaseRateEntries({ currency, exchangeRate: 1 }).get("exchange");
    return rates.find(rate => rate.currency === entry?.currency)?.rateToRIYAL ?? 0;
  };
  const newExtra = () => onChange({ additionalCosts: [...additional, { id: globalThis.crypto?.randomUUID?.() ?? `fee-${Date.now()}-${additional.length}`, label: "", amount: 0, currency: RIAL, rate: 1 }] });
  const changeExtra = (id: string, patch: Partial<AdditionalPurchaseCost>) =>
    onChange({ additionalCosts: additional.map(row => row.id === id ? { ...row, ...patch } : row) });
  const baseRial = goods * orderRate;
  const feeRial = (value.remittanceFeeForeign ?? 0) * orderRate + value.remittanceFeeRIYAL;
  const freightRial = (value.shippingCostForeign ?? 0) * shipping.rate + value.shippingCostRIYAL;
  const dash = <span className="text-slate-400">—</span>;
  return <section className="overflow-hidden rounded-2xl border border-sky-200 bg-white text-sm">
    <div className="border-b border-sky-200 bg-sky-50 px-4 py-3">
      <p className="text-xs text-sky-800">محاسبهٔ بهای تمام‌شده</p>
      <h4 className="font-bold text-sky-950 sm:text-lg">نرخ‌ها و هزینه‌های سفارش</h4>
    </div>
    <div className="space-y-4 p-3 sm:p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">
          <span>{rateLabel} <span className="font-normal">(ریال به {value.currency})</span></span>
          <Numeric id="po-order-rate" label="نرخ ارز حوالهٔ صرافی" value={orderRate} set={exchangeRate => onChange({ exchangeRate })} required={rateRequired} disabled={value.currency === RIAL} />
        </label>
        <div><p className="mb-1 text-xs font-semibold text-slate-700">نرخ آزاد هنگام ثبت نرخ حواله</p>{actualMarket("exchange")}</div>
        <div className="text-xs font-semibold text-slate-700"><p className="mb-1">ارزش کالا پس از تسعیر با نرخ صرافی</p><p className="rounded-lg bg-sky-50 p-2 text-sky-900"><bdi>{formatMoney(baseRial)}</bdi> ریال</p></div>
      </div>
      <div>
        <h5 className="mb-2 text-sm font-bold text-slate-800">حواله، حمل و ترخیص</h5>
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <Columns name="نوع هزینه" />
          <CostRow title="کارمزد حواله" amount={<>
            <Numeric label="کارمزد حواله" value={value.remittanceFeeForeign ?? 0} set={remittanceFeeForeign => onChange({ remittanceFeeForeign })} />
            {value.remittanceFeeRIYAL > 0 && <label className="mt-1 block text-[10px]">کارمزد ثبت‌شده به ریال<Numeric label="کارمزد حواله ریالی" value={value.remittanceFeeRIYAL} set={remittanceFeeRIYAL => onChange({ remittanceFeeRIYAL })} /></label>}
          </>} currency={value.currency} rate={value.currency === RIAL ? dash : <span className="text-xs">نرخ حوالهٔ صرافی</span>} market={actualMarket("remittance")} total={feeRial} />
          <CostRow title="حمل بین‌المللی" amount={<>
            <Numeric id="po-shipping-cost" label="هزینه حمل بین‌المللی" value={value.shippingCostForeign ?? 0} set={shippingCostForeign => onChange({ shippingCostForeign })} />
            {value.shippingCostRIYAL > 0 && <label className="mt-1 block text-[10px]">حمل ثبت‌شده به ریال<Numeric label="هزینه حمل ریالی" value={value.shippingCostRIYAL} set={shippingCostRIYAL => onChange({ shippingCostRIYAL })} /></label>}
          </>} currency={currencySelect("ارز صورتحساب حمل", shipping.currency, next => onChange({
            shippingCurrency: next === value.currency ? "" : next,
            shippingExchangeRate: next === value.currency || next === RIAL ? 0 : rateFor(next),
          }), "po-shipping-currency")} rate={shipping.currency === RIAL ? dash : <Numeric id="po-shipping-rate" label="نرخ اعلامی شرکت حمل" value={value.shippingExchangeRate ?? 0} set={shippingExchangeRate => onChange({ shippingExchangeRate })}
            placeholder={shipping.currency === value.currency ? "نرخ حواله در صورت خالی بودن" : "نرخ شرکت حمل"} />} market={actualMarket("freight")} total={freightRial} />
          <CostRow title="ترخیص گمرک" amount={<Numeric label="هزینه ترخیص گمرک" value={value.customsDutyRIYAL} set={customsDutyRIYAL => onChange({ customsDutyRIYAL })} />} currency="ریال" rate={dash} market={actualMarket("customs")} total={value.customsDutyRIYAL} />
          <CostRow title="حمل داخلی" amount={<Numeric label="هزینه حمل داخلی" value={value.domesticShippingRial ?? 0} set={domesticShippingRial => onChange({ domesticShippingRial })} />} currency="ریال" rate={dash} market={actualMarket("domestic")} total={value.domesticShippingRial ?? 0} />
        </div>
        {shippingError && <p role="alert" className="mt-2 text-xs text-rose-700">{shippingError}</p>}
      </div>
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h5 className="text-sm font-bold text-slate-800">هزینه‌های جانبی</h5>
          <button type="button" disabled={additional.length >= 30} onClick={newExtra} className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 disabled:opacity-50"><Plus size={14} /> افزودن هزینه جانبی</button>
        </div>
        {!!additional.length && <div className="overflow-hidden rounded-xl border border-slate-200">
          <Columns name="عنوان هزینه" />
          {additional.map(row => <CostRow key={row.id} title={
            <div className="flex gap-1">
              <input aria-label="عنوان هزینه جانبی" placeholder="مثلاً بیمه یا انبارداری" value={row.label} onChange={e => changeExtra(row.id, { label: e.target.value })} maxLength={140} required className={input} />
              <button type="button" aria-label="حذف هزینه جانبی" className="shrink-0 px-1 text-rose-700" onClick={() => onChange({ additionalCosts: additional.filter(cost => cost.id !== row.id) })}><Trash2 size={14} /></button>
            </div>
          } amount={<Numeric label="مبلغ هزینه جانبی" value={row.amount} set={amount => changeExtra(row.id, { amount })} required />}
            currency={currencySelect("ارز هزینه جانبی", row.currency, next => changeExtra(row.id, { currency: next, rate: next === RIAL ? 1 : rateFor(next) }))}
            rate={row.currency === RIAL ? dash : <Numeric label="نرخ تسعیر هزینه جانبی" value={row.rate} set={rate => changeExtra(row.id, { rate })} required />}
            market={actualMarket(`additional-${row.id}`)} total={additionalCostRial(row)} />)}
        </div>}
      </div>
      <p className="text-[11px] leading-5 text-slate-600">نرخ آزاد هر ردیف همراه با زمان ثبت نگهداری می‌شود. بهای تمام‌شده بر اساس نرخ واقعی هر ردیف محاسبه می‌شود.</p>
      <div className="grid overflow-hidden rounded-xl border border-sky-200 lg:grid-cols-[2fr_1fr]">
        <div className="grid gap-x-4 gap-y-1 bg-slate-50 p-3 text-xs sm:grid-cols-2">
          {([
            ["ارزش خرید کالا", baseRial], ["کارمزد حواله", feeRial], ["حمل بین‌المللی", freightRial],
            ["ترخیص گمرک", value.customsDutyRIYAL], ["حمل داخلی", value.domesticShippingRial ?? 0],
            ["هزینه‌های جانبی", additional.reduce((sum, row) => sum + additionalCostRial(row), 0)],
          ] as const).map(([label, amount]) => <div key={label} className="flex flex-wrap justify-between gap-1"><span>{label}</span><span className="font-semibold"><bdi>{formatMoney(amount)}</bdi> ریال</span></div>)}
        </div>
        <div className="bg-sky-900 p-3 text-white">
          <p className="text-xs text-sky-100">بهای تمام‌شدهٔ سفارش</p>
          <p className="text-lg font-bold"><bdi>{formatMoney(totalRial)}</bdi> ریال</p>
          {value.currency !== RIAL && <p className="text-xs text-sky-100">معادل <bdi>{formatMoney(totalForeign)}</bdi> {value.currency} بر پایهٔ نرخ حواله</p>}
        </div>
      </div>
    </div>
  </section>;
}

function valueToEntries(value: CostFields) {
  return {
    ...value, shippingCostRial: value.shippingCostRIYAL, remittanceFeeRial: value.remittanceFeeRIYAL,
    customsDutyRial: value.customsDutyRIYAL,
  };
}
