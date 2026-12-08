import { useState, useSyncExternalStore } from 'react';
import { applyTheme, readTheme, type ThemeChoice } from './theme';

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)');
const onSystemChange = (notify: () => void) => {
  const query = systemDark();
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};

const STARS = [1, 2, 3, 4, 5, 6];

/** Un solo botón de tema: sigue al sistema hasta el primer toque y desde ahí alterna claro y oscuro. */
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  const prefersDark = useSyncExternalStore(onSystemChange, () => systemDark().matches);
  const dark = choice === 'dark' || (choice === 'system' && prefersDark);
  const label = dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro';
  return (
    <button
      type="button"
      className={`sky-toggle ${className}`.trim()}
      data-sky={dark ? 'night' : 'day'}
      aria-label={label}
      title={label}
      onClick={() => {
        const next = dark ? 'light' : 'dark';
        applyTheme(next, true);
        setChoice(next);
      }}
    >
      <span className="sky-night" aria-hidden="true">
        {STARS.map((n) => (
          <i key={n} />
        ))}
      </span>
      <span className="sky-body sky-moon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="currentColor" focusable="false" aria-hidden="true">
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
        </svg>
      </span>
      <span className="sky-body sky-sun" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          focusable="false"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" fill="currentColor" />
          <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
        </svg>
      </span>
    </button>
  );
}
