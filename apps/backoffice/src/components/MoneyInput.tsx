import { type InputHTMLAttributes, useLayoutEffect, useRef } from 'react';
import { fmtInt } from '../lib/api';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'inputMode' | 'type'> & {
  /** Solo dígitos, sin separadores ("1500000"). Vacío si no hay monto. */
  value: string;
  onChange: (digits: string) => void;
};

const digitsOf = (s: string) => s.replace(/\D/g, '').replace(/^0+(?=\d)/, '');

/** Monto en guaraníes: separador de miles al escribir, sin decimales. El estado del formulario sigue siendo solo dígitos. */
export function MoneyInput({ value, onChange, ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  // Cuántos dígitos quedan a la izquierda del cursor: el cursor se coloca igual después de reformatear.
  const digitsBeforeCaret = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const n = digitsBeforeCaret.current;
    digitsBeforeCaret.current = null;
    if (!el || n === null || document.activeElement !== el) return;
    let pos = 0;
    for (let seen = 0; pos < el.value.length && seen < n; pos++) if (/\d/.test(el.value[pos] ?? '')) seen++;
    el.setSelectionRange(pos, pos);
  });

  return (
    <input
      {...rest}
      ref={ref}
      inputMode="numeric"
      autoComplete="off"
      value={value === '' ? '' : fmtInt(Number(value))}
      onChange={(e) => {
        const raw = e.target.value;
        digitsBeforeCaret.current = (raw.slice(0, e.target.selectionStart ?? raw.length).match(/\d/g) ?? []).length;
        onChange(digitsOf(raw));
      }}
    />
  );
}
