import { useState } from 'react';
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
      {OPTIONS.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={choice === value}
          onClick={() => {
            applyTheme(value);
            setChoice(value);
          }}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}
