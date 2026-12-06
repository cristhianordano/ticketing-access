import { type CSSProperties, useState } from 'react';
import { applyTheme, readTheme, type ThemeChoice } from './theme';

const OPTIONS: [ThemeChoice, string][] = [
  ['system', 'Sistema'],
  ['light', 'Claro'],
  ['dark', 'Oscuro'],
];

/** Selector de tema en tres opciones. Usa botones con estado aria-pressed para que se lea como elección. */
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  return (
    <fieldset className={`segmented ${className}`.trim()}>
      <legend className="sr-only">Tema de color</legend>
      <span className="segmented-thumb" aria-hidden="true" style={{ '--i': OPTIONS.findIndex(([v]) => v === choice) } as CSSProperties} />
      {OPTIONS.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={choice === value}
          onClick={() => {
            applyTheme(value, true);
            setChoice(value);
          }}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}
