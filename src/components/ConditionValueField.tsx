import GroupedNumberInput from "./GroupedNumberInput";
import { conditionValueList } from '../utils/workflowConditions';

/**
 * The box a workflow condition's value is typed or picked in.
 *
 * Its own component because its failure is one a type-check cannot see: a
 * control that draws perfectly, reads its value perfectly and never calls back
 * — the «switch that does nothing» shape this codebase keeps repairing — and
 * because `SettingsView` is far too large to render in `test:ui`. Here it is
 * driven directly.
 *
 * **Three shapes, and the operator decides between two of them.** «یکی از
 * این‌ها باشد» names a *list*, so a single dropdown beside it would be a
 * control that contradicts the operator it is answering: pick `in`, then be
 * able to name exactly one value. A field with a closed list therefore draws
 * ticks; one without draws the same box every other operator gets, where the
 * separator is typed by hand.
 *
 * The list is written back with the **Persian** comma, because that is what
 * somebody reading this screen would type, and `conditionValueList` takes
 * either — the fold is one copy so the two cannot disagree.
 */

const MONETARY_FIELDS = ['proformaAmount', 'totalAmount', 'price', 'amountRIYAL', 'buyingPrice', 'sellingPrice'];
const STOCK_FIELDS = ['stockLevel', 'minStockLevel'];

export interface ConditionValueFieldProps {
  /** The condition's field id — only its being numeric matters here. */
  field: string;
  operator: string;
  value: string;
  /** What the field may hold, when it is a closed list. */
  options: readonly string[];
  onChange: (value: string) => void;
}

export function ConditionValueField({
  field, operator, value, options, onChange,
}: ConditionValueFieldProps) {
  const monetary = MONETARY_FIELDS.includes(field);
  const numeric = monetary || STOCK_FIELDS.includes(field);

  if (operator === 'in' && options.length > 0) {
    const picked = conditionValueList(value);
    return (
      <div className="flex flex-wrap items-center gap-2" data-condition-values>
        {options.map((val) => {
          const on = picked.includes(val);
          return (
            <label
              key={val}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border cursor-pointer transition ${
                on
                  ? 'bg-sky-50 border-sky-200 text-sky-700 font-bold'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={() => onChange(
                  (on ? picked.filter((v) => v !== val) : [...picked, val]).join('، '),
                )}
                className="rounded border-slate-300 text-sky-500 focus:ring-sky-500"
              />
              <span>{val}</span>
            </label>
          );
        })}
      </div>
    );
  }

  /*
   * A typed box: for a figure, for a field with no closed list, and for an `in`
   * on such a field — where the separator is the person's own comma.
   */
  const inputClass = "border border-slate-200 rounded-lg p-2 bg-white focus:outline-none focus:border-sky-500 font-mono text-left";
  if (monetary && operator !== 'in') {
    return <GroupedNumberInput value={value} onChange={onChange} placeholder="مقدار مورد نظر" className={inputClass} />;
  }

  if (numeric || options.length === 0 || operator === 'in') {
    return (
      <input
        type={numeric && operator !== 'in' ? 'number' : 'text'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={
          operator === 'in' ? 'مقدارها را با «،» جدا کنید'
            : STOCK_FIELDS.includes(field) ? 'تعداد'
              : 'مقدار مورد نظر'
        }
        className={inputClass}
      />
    );
  }

  /*
   * A stored value the list does not hold is drawn, disabled and named, rather
   * than left to the placeholder: a `<select>` whose value matches no option
   * renders the first one, so the screen would read as unanswered while the
   * rule holds a value that can never match — which is exactly what a rule
   * saved with a mistyped list entry looks like.
   */
  const stale = value !== '' && !options.includes(value);

  return (
    <div className="flex flex-col gap-1">
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`border rounded-lg p-2 bg-white focus:outline-none focus:border-sky-500 ${
        stale ? 'border-amber-400' : 'border-slate-200'
      }`}
      data-condition-select
    >
      <option value="">-- انتخاب مقدار --</option>
      {stale && <option value={value} disabled>{value} (در فهرست نیست)</option>}
      {options.map((val) => (
        <option key={val} value={val}>{val}</option>
      ))}
    </select>
    {stale && (
      <span className="text-[10px] text-amber-700" data-condition-stale>
        این مقدار دقیقاً در فهرست نیست و شرط هیچ‌وقت برقرار نمی‌شود؛ یکی از گزینه‌ها را انتخاب کنید.
      </span>
    )}
    </div>
  );
}

export default ConditionValueField;
