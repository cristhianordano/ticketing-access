import { type CSSProperties, useState } from 'react';
import { applyTheme, readTheme, type ThemeChoice } from './theme';

// Monitor, sol y luna: mismo trazo de 2 sobre una caja de 24.
const OPTIONS: [ThemeChoice, string, string][] = [
  ['system', 'Tema del sistema', 'M3 4h18v12H3zM8 20h8M12 16v4'],
  [
    'light',
    'Tema claro',
    'M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4',
  ],
  ['dark', 'Tema oscuro', 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z'],
];

/** Selector de tema en tres opciones. Usa botones con estado aria-pressed para que se lea como elección. */
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  return (
    <fieldset className={`segmented ${className}`.trim()}>
      <legend className="sr-only">Tema de color</legend>
      <span className="segmented-thumb" aria-hidden="true" style={{ '--i': OPTIONS.findIndex(([v]) => v === choice) } as CSSProperties} />
      {OPTIONS.map(([value, label, icon]) => (
        <button
          key={value}
          type="button"
          aria-pressed={choice === value}
          aria-label={label}
          title={label}
          onClick={() => {
            applyTheme(value, true);
            setChoice(value);
          }}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
            focusable="false"
          >
            <path d={icon} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ))}
    </fieldset>
  );
}
