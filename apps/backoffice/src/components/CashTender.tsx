import { fmtInt, gs } from '../lib/api';
import { quickCash } from '../lib/sale';
import { MoneyInput } from './MoneyInput';

/** Cobro en efectivo: lo recibido, billetes comunes y el vuelto. Una sola forma en Venta y en Mi puesto. */
export function CashTender({ due, received, onChange }: { due: number; received: string; onChange: (digits: string) => void }) {
  if (due <= 0) return null;
  const short = received !== '' && Number(received) < due ? due - Number(received) : 0;
  return (
    <>
      <label>
        Recibido (Gs.)
        <MoneyInput value={received} onChange={onChange} />
      </label>
      {/* biome-ignore lint/a11y/useSemanticElements: grupo de botones con nombre, no un conjunto de campos de formulario */}
      <div className="quick-cash" role="group" aria-label="Recibido rápido">
        <button type="button" onClick={() => onChange(String(due))}>
          Justo
        </button>
        {quickCash(due).map((amount) => (
          <button type="button" key={amount} onClick={() => onChange(String(amount))}>
            {fmtInt(amount)}
          </button>
        ))}
      </div>
      {received !== '' && (
        <p className={short ? 'vuelto bad' : 'vuelto'} role="status">
          {short ? (
            `Faltan ${gs(short)}`
          ) : (
            <>
              <span>Vuelto:</span> <span className="num">{gs(Number(received) - due)}</span>
            </>
          )}
        </p>
      )}
    </>
  );
}
