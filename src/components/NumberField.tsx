import { useEffect, useRef, useState } from 'react';
import GroupedNumberInput from './GroupedNumberInput';
import { clampNumber, isPartialNumber, parseDecimalInput, toLatinDigits } from '../utils/numberInput';

/**
 * A numeric box that can actually be typed into.
 *
 * It is a text input, deliberately. `<input type="number">` reports a value
 * that is not yet a complete number as the empty string, so the decimal point
 * in «0.7» never reaches the code and the controlled value snaps back to "0" —
 * see `src/utils/numberInput.ts` for the whole story. Here the typed text is
 * held as it is and a number is reported only once there is one.
 *
 * `inputMode="decimal"` still brings up the numeric keypad on a phone, and
 * Persian digits are accepted because a figure typed on a Persian keyboard is
 * the same figure.
 */

interface Props {
  value: number | null | undefined;
  onChange: (value: number) => void;
  onClear?: () => void;
  grouped?: boolean;
  required?: boolean;
  min?: number;
  max?: number;
  /** Whole numbers only — a decimal point is simply not accepted. */
  integer?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  title?: string;
}

export default function NumberField({
  value, onChange, onClear, grouped, required, min, max, integer, placeholder, className, disabled, id, "aria-label": ariaLabel, title,
}: Props) {
  const [draft, setDraft] = useState(() => String(value ?? ''));
  const focused = useRef(false);

  /*
   * Re-seeded only when the stored figure really changes, and never while the
   * box has focus.
   *
   * The dependency is a primitive, so this cannot fire on a parent re-render
   * the way an object-prop effect does; the focus guard is for the other case —
   * the figure changing *because of* what is being typed, which would otherwise
   * rewrite the box under the cursor.
   */
  useEffect(() => {
    if (focused.current) return;
    setDraft(String(value ?? ''));
  }, [value]);

  const handle = (text: string) => {
    const latin = toLatinDigits(text);
    const cleaned = integer ? latin.replace(/\./g, '') : latin;
    // A keystroke that can never become a number is simply not accepted, which
    // is the one thing `type="number"` did well.
    if (!isPartialNumber(cleaned)) return;
    setDraft(cleaned);

    const parsed = parseDecimalInput(cleaned);
    // null means "not a number yet" — «0.», «-», «». Keep the text, write
    // nothing: the alternative is reading half a number as a decision.
    if (parsed === null) {
      if (cleaned === '') onClear?.();
      return;
    }
    onChange(clampNumber(integer ? Math.trunc(parsed) : parsed, min, max));
  };

  const leave = () => {
    focused.current = false;
    // Restore the stored figure or show the clamped result of the draft.
    const parsed = parseDecimalInput(draft);
    const result = parsed === null ? value : (integer ? Math.trunc(parsed) : parsed);
    setDraft(result == null ? '' : String(clampNumber(result, min, max)));
  };
  const inputProps = {
    id, "aria-label": ariaLabel, title, value: draft, disabled, placeholder, className, required,
    onFocus: () => { focused.current = true; },
    onBlur: leave,
  };

  return grouped
    ? <GroupedNumberInput {...inputProps} integer={integer} onChange={handle} />
    : <input {...inputProps} type="text" inputMode={integer ? 'numeric' : 'decimal'} onChange={(e) => handle(e.target.value)} />;
}
