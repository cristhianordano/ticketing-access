import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { api, fmtInt } from '../lib/api';
import type { Need, Person } from '../lib/sale';

/** En Paraguay las cédulas aún no pasan de 7 cifras. */
const CEDULA_DIGITS = 7;

/** Enter pasa al campo siguiente de la venta; en el último, cierra el teclado. */
function next(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const fields = [...(e.currentTarget.form?.querySelectorAll<HTMLInputElement>('[data-flow]') ?? [])];
  const following = fields[fields.indexOf(e.currentTarget) + 1];
  if (following) following.focus();
  else e.currentTarget.blur();
}

/** Cédula y nombre de una persona. La cédula va primero: si ya compró antes, el nombre se completa solo. */
export function PersonFields({
  eventId,
  person,
  onChange,
  prefix,
  need,
}: {
  eventId: string;
  person: Person;
  onChange: (patch: Partial<Person>) => void;
  /** Para lectores de pantalla cuando hay varias personas. */
  prefix?: string;
  /** El evento puede dispensar el nombre o la cédula: se dejan en blanco. */
  need?: Need;
}) {
  const nameInput = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState('');
  const latest = useRef({ person, onChange });
  latest.current = { person, onChange };
  const { document: doc, other } = person;

  useEffect(() => {
    if (other || !eventId || doc.length < 6) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const { name } = await api<{ name: string | null }>('/v1/sales/buyer-lookup', { body: { eventId, document: doc } });
        // No se pisa lo que el cajero ya escribió.
        if (stale || !name || latest.current.person.name) return;
        latest.current.onChange({ name });
        setFound(name);
      } catch {
        // Es una ayuda: si falla, el nombre se escribe a mano.
      }
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [doc, other, eventId]);

  // Si cambia la cédula, el nombre completado para la anterior ya no vale.
  const setDocument = (document: string) => {
    onChange(found && person.name === found ? { document, name: '' } : { document });
    setFound('');
  };

  return (
    <>
      <div className="doc-field">
        <label>
          <span>
            {prefix && <span className="sr-only">{prefix}</span>}
            {other ? 'Documento' : 'Cédula'}
            {need?.document === false ? ' (opcional)' : ''}
          </span>
          <input
            data-flow
            value={other || !doc ? doc : fmtInt(Number(doc))}
            onChange={(e) => {
              if (other) return setDocument(e.target.value);
              const digits = e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, CEDULA_DIGITS);
              if (digits === doc) return;
              setDocument(digits);
              // El teclado numérico del iPhone no tiene Enter: al completar las 7 cifras se pasa solo al nombre.
              if (digits.length === CEDULA_DIGITS) nameInput.current?.focus();
            }}
            onKeyDown={next}
            inputMode={other ? 'text' : 'numeric'}
            enterKeyHint="next"
            autoComplete="off"
          />
        </label>
        <button
          type="button"
          className="link"
          onClick={() => {
            onChange({ other: !other, document: '' });
            setFound('');
          }}
        >
          {other ? 'Usar cédula' : 'Otro documento'}
        </button>
      </div>
      <label>
        <span>
          {prefix && <span className="sr-only">{prefix}</span>}
          Nombre y apellido{need?.name === false ? ' (opcional)' : ''}
        </span>
        <input
          data-flow
          ref={nameInput}
          value={person.name}
          onChange={(e) => onChange({ name: e.target.value })}
          onKeyDown={next}
          autoCapitalize="words"
          enterKeyHint="next"
          autoComplete="off"
        />
        {found && person.name === found && (
          <span className="muted" role="status">
            Nombre de una compra anterior. Verifíquelo.
          </span>
        )}
      </label>
    </>
  );
}
