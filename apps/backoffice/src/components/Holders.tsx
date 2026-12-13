import { SectorPlate } from '@acceso/design/SectorPlate';
import { useEffect, useRef, useState } from 'react';
import { nextIncomplete, type Person, personReady } from '../lib/sale';
import { PersonFields } from './PersonFields';

export interface HolderItem {
  /** Posición en la venta (0 es la entrada 1). */
  i: number;
  h: Person;
  sector: string;
}

/** Con muchas entradas se carga un titular a la vez: la pantalla no crece con la venta. */
export function Holders({
  eventId,
  items,
  onChange,
  requireName = true,
}: {
  eventId: string;
  requireName?: boolean;
  items: HolderItem[];
  onChange: (i: number, patch: Partial<Person>) => void;
}) {
  const people = items.map((x) => x.h);
  const [at, setAt] = useState(() => Math.max(0, nextIncomplete(people, -1, requireName)));
  const card = useRef<HTMLFieldSetElement>(null);
  const focus = useRef(false);
  const current = Math.min(at, items.length - 1);
  const item = items[current];
  const ready = people.filter((p) => personReady(p, requireName)).length;

  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    card.current?.parentElement?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    card.current?.querySelector('input')?.focus();
  });

  const go = (to: number) => {
    focus.current = true;
    setAt(to);
  };
  const next = () => {
    const to = nextIncomplete(people, current, requireName);
    if (to >= 0) go(to);
  };

  if (!item) return null;
  return (
    <div className="holders">
      <p className="muted" role="status">
        {ready} de {items.length} listas
      </p>
      <ol className="holder-chips">
        {items.map((x, n) => {
          const done = personReady(x.h, requireName);
          return (
            <li key={x.i}>
              <button
                type="button"
                className={done ? 'done' : undefined}
                aria-current={n === current ? 'true' : undefined}
                aria-label={`Entrada ${x.i + 1}, ${x.sector}, ${done ? x.h.name : 'faltan datos'}`}
                onClick={() => go(n)}
              >
                <SectorPlate name={x.sector} size="sm" />
                <strong>{x.i + 1}</strong>
                <span>{done ? x.h.name : 'Falta'}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <fieldset
        key={item.i}
        ref={card}
        className="holder-card"
        // Enter en el nombre pasa a la próxima entrada sin datos.
        onKeyDownCapture={(e) => {
          const fields = card.current?.querySelectorAll('[data-flow]');
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.target !== fields?.[fields.length - 1]) return;
          e.preventDefault();
          e.stopPropagation();
          next();
        }}
      >
        <legend className="with-plate">
          <SectorPlate name={item.sector} size="sm" />
          Entrada {item.i + 1} · {item.sector}
        </legend>
        <div className="two">
          <PersonFields eventId={eventId} person={item.h} onChange={(patch) => onChange(item.i, patch)} />
        </div>
        <button type="button" className="start" onClick={next} disabled={nextIncomplete(people, current, requireName) < 0}>
          Siguiente sin datos
        </button>
      </fieldset>
    </div>
  );
}
