import { type ReactNode, useLayoutEffect, useRef } from 'react';

/**
 * Una tabla ancha se desplaza dentro de su caja en vez de empujar toda la página. Enfocable, para poder moverla con el teclado.
 * En celular (≤600 px) cada fila se muestra como una tarjeta: el encabezado de cada columna pasa a ser la etiqueta de su celda.
 */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  // Sin lista de dependencias: las filas cambian cuando cambian los datos y las etiquetas deben seguirlas.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const labels = Array.from(root.querySelectorAll('thead th')).map((th) => th.textContent?.trim() ?? '');
    // Al pasar a tarjetas el navegador pierde la semántica de tabla: se declara explícita.
    root.querySelector('table')?.setAttribute('role', 'table');
    for (const tr of root.querySelectorAll('tr')) {
      tr.setAttribute('role', 'row');
      Array.from(tr.children).forEach((cell, i) => {
        const header = cell.tagName === 'TH';
        cell.setAttribute('role', header ? 'columnheader' : 'cell');
        if (!header) cell.setAttribute('data-label', cell.hasAttribute('colspan') ? '' : (labels[i] ?? ''));
      });
    }
  });
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: región con scroll: sin foco, el teclado no puede desplazarla
    <section ref={ref} className="table-scroll" aria-label={label} tabIndex={0}>
      {children}
    </section>
  );
}
