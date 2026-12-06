/* Preferencia de tema. Se guarda por navegador; si el almacenamiento falla, rige el sistema. */

export type ThemeChoice = 'system' | 'light' | 'dark';

const THEME_KEY = 'acceso-theme';

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

let animTimer: number | undefined;

/** `animate`: transición suave y simultánea de todos los colores; solo al cambiar el tema a mano, no al arrancar. */
export function applyTheme(choice: ThemeChoice, animate = false): void {
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-anim');
    window.clearTimeout(animTimer);
    animTimer = window.setTimeout(() => root.classList.remove('theme-anim'), 450);
  }
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  try {
    if (choice === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // sin almacenamiento: el cambio dura hasta recargar
  }
  syncThemeColor();
}

/** El color de la barra del navegador en el celular acompaña al tema que se ve. */
function syncThemeColor(): void {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const explicit = document.documentElement.getAttribute('data-theme');
  const resolved = explicit === 'dark' || (explicit !== 'light' && dark) ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#0e1114' : '#e9ebec');
}

/** Se llama al arrancar la app, después del script del index.html que evita el destello. */
export function initDisplay(): void {
  applyTheme(readTheme());
  // Si el sistema cambia de tema mientras la app está abierta, con preferencia "sistema" se refleja al instante.
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeColor);
}
