import { useLayoutEffect, useRef, type ChangeEvent, type ComponentPropsWithoutRef } from 'react';
import { groupedCaret, groupNumericInput, ungroupNumericInput } from '../utils/numberInput';

interface Props extends Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'value' | 'onChange' | 'min' | 'max'> {
  value: string | number | null | undefined;
  onChange: (raw: string) => void;
  min?: number;
  max?: number;
  integer?: boolean;
}

/** A grouped display over an unformatted number draft. */
export default function GroupedNumberInput({
  value, onChange, min, max, integer, dir = 'ltr', ...props
}: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const raw = String(value ?? '');
  const display = groupNumericInput(raw);

  useLayoutEffect(() => {
    const text = ungroupNumericInput(raw);
    const number = Number(text);
    let error = '';
    if (text !== '') {
      if (!Number.isFinite(number) || (integer && !Number.isInteger(number))) {
        error = 'عدد معتبر وارد کنید.';
      } else if ((min !== undefined && number < min) || (max !== undefined && number > max)) {
        error = 'عدد باید در محدودهٔ مجاز باشد.';
      }
    }
    ref.current?.setCustomValidity(error);
  }, [raw, min, max, integer]);

  const handle = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const next = ungroupNumericInput(input.value);
    const pattern = integer ? /^-?\d*$/ : /^-?\d*\.?\d*$/;
    if (!pattern.test(next)) return;
    if (input.selectionStart != null) {
      const from = ungroupNumericInput(input.value.slice(0, input.selectionStart)).length;
      const to = ungroupNumericInput(input.value.slice(0, input.selectionEnd ?? input.selectionStart)).length;
      const grouped = groupNumericInput(next);
      if (input.value !== grouped) {
        // Also restore the caret when only a separator was erased and the
        // parent has the same raw value, so there may be no React render.
        input.value = grouped;
        const left = groupedCaret(grouped, from);
        const right = groupedCaret(grouped, to);
        // A forward delete beside a comma should reach the next digit on
        // the following key press, even if formatting just put the comma back.
        const forward = (event.nativeEvent as InputEvent | undefined)?.inputType === 'deleteContentForward';
        const skipComma = forward && next === ungroupNumericInput(raw) && grouped[left] === ',';
        input.setSelectionRange(skipComma ? left + 1 : left, skipComma ? right + 1 : right);
      }
    }
    onChange(next);
  };

  return (
    <input
      {...props}
      ref={ref}
      type="text"
      dir={dir}
      inputMode={integer ? 'numeric' : 'decimal'}
      value={display}
      onChange={handle}
    />
  );
}
