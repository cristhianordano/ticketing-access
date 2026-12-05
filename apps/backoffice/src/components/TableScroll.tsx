import type { ReactNode } from 'react';

/** Una tabla ancha se desplaza dentro de su caja en vez de empujar toda la página. Enfocable, para poder moverla con el teclado. */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: región con scroll: sin foco, el teclado no puede desplazarla
    <section className="table-scroll" aria-label={label} tabIndex={0}>
      {children}
    </section>
  );
}
