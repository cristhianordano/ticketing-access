import type { Permission } from '@acceso/contracts';
import { useEffect, useState } from 'react';
import { Confirm } from '../components/Confirm';
import { Dialog } from '../components/Dialog';
import { LoadError } from '../components/LoadError';
import { MoneyInput } from '../components/MoneyInput';
import { Skeleton } from '../components/Skeleton';
import { ApiProblem, api, gs, type ShiftSummary, when } from '../lib/api';
import { cashDifference } from '../lib/cash';

interface Report extends ShiftSummary {
  declaredAmount: number;
  difference: number;
  physicalSold: number;
  physicalPending: number;
}

const METHOD: Record<string, string> = { cash: 'Efectivo', pos: 'Tarjeta (POS)', transfer: 'Transferencia', courtesy: 'Cortesías' };

export function Shift({
  shift,
  unverified,
  onChange,
  permissions,
}: {
  permissions: Permission[];
  shift: ShiftSummary | null | undefined;
  /** No se pudo consultar el turno: no se ofrece abrir uno nuevo, podría haber otro abierto. */
  unverified?: boolean;
  onChange: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report>();
  const [confirming, setConfirming] = useState(false);
  // Efectivo con que abre caja el personal de venta. Solo el administrador lo cambia, y solo él escribe el monto al abrir.
  const isAdmin = permissions.includes('shift.manage_opening');
  const [standard, setStandard] = useState<number>();
  const [saved, setSaved] = useState(false);
  // Corrección del efectivo inicial del turno abierto (solo administrador). Valor en edición, o null si no se está editando.
  const [fixing, setFixing] = useState<string | null>(null);
  const needsStandard = shift === null;
  useEffect(() => {
    if (!needsStandard) return;
    api<{ openingAmount: number }>('/v1/shifts/opening-default').then(
      (r) => {
        setStandard(r.openingAmount);
        setAmount((a) => (isAdmin && a === '' ? String(r.openingAmount) : a));
      },
      () => setStandard(undefined),
    );
  }, [needsStandard, isAdmin]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setAmount('');
      onChange();
    } catch (e) {
      setError(e instanceof ApiProblem ? e.message : 'Error inesperado');
    }
    setBusy(false);
  }

  if (shift === undefined) return <Skeleton />;

  if (report) {
    return (
      <section className="panel narrow">
        <h2>Turno cerrado</h2>
        <Totals s={report} />
        <dl className="sum">
          <div>
            <dt>Entradas físicas vendidas en el turno</dt>
            <dd>{report.physicalSold}</dd>
          </div>
          {report.physicalPending > 0 && (
            <div className="bad">
              <dt>Entradas físicas sin rendir (siguen en su puesto)</dt>
              <dd>{report.physicalPending}</dd>
            </div>
          )}
          <div>
            <dt>Efectivo declarado</dt>
            <dd>{gs(report.declaredAmount)}</dd>
          </div>
          <div className={report.difference === 0 ? 'good' : 'bad'}>
            <dt>Diferencia</dt>
            <dd>
              {report.difference === 0
                ? 'Caja cuadrada'
                : `${report.difference > 0 ? 'Sobra' : 'Falta'} ${gs(Math.abs(report.difference))}`}
            </dd>
          </div>
        </dl>
        <button type="button" className="primary" onClick={() => setReport(undefined)}>
          Listo
        </button>
      </section>
    );
  }

  if (!shift && unverified) {
    return (
      <LoadError
        text="No se pudo verificar el turno de caja. Hasta saber si hay uno abierto no se puede vender ni abrir otro."
        onRetry={onChange}
      />
    );
  }

  if (!shift) {
    return (
      <section className="panel narrow">
        <h2>Abrir turno de caja</h2>
        {isAdmin ? (
          <>
            <p className="muted">Para vender hay que abrir el turno con el efectivo inicial de la caja.</p>
            <label>
              Efectivo inicial (₲)
              <MoneyInput value={amount} onChange={setAmount} placeholder="0" />
            </label>
            <button
              type="button"
              disabled={busy || amount === ''}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  await api('/v1/admin/opening-default', { method: 'PUT', body: { openingAmount: Number(amount) } });
                  setStandard(Number(amount));
                  setSaved(true);
                } catch (e) {
                  setError(e instanceof ApiProblem ? e.message : 'Error inesperado');
                }
                setBusy(false);
              }}
            >
              Usar como efectivo inicial de los demás
            </button>
            {saved && <p className="muted">Guardado: el resto del personal abre con {gs(standard ?? 0)}.</p>}
          </>
        ) : (
          <>
            <p className="muted">Para vender hay que abrir el turno. El efectivo inicial lo define el administrador.</p>
            <dl className="sum">
              <div>
                <dt>Efectivo inicial</dt>
                <dd>{standard === undefined ? '…' : gs(standard)}</dd>
              </div>
            </dl>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="primary"
          disabled={busy || (!isAdmin && standard === undefined)}
          onClick={() =>
            run(async () => void (await api('/v1/shifts/open', { body: isAdmin ? { openingAmount: Number(amount || 0) } : {} })))
          }
        >
          Abrir turno
        </button>
      </section>
    );
  }

  const counted = cashDifference(Number(amount || 0), shift.expectedCash);

  return (
    <section className="panel narrow">
      <h2>Turno abierto</h2>
      <p className="muted">Desde {when(shift.openedAt)}</p>
      <Totals s={shift} plate />
      {isAdmin && (
        <button type="button" className="ghost small start" onClick={() => setFixing(String(shift.openingAmount))}>
          Corregir efectivo inicial
        </button>
      )}
      {fixing !== null && (
        <Dialog title="Corregir efectivo inicial" onClose={() => setFixing(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              try {
                await api(`/v1/shifts/${shift.shiftId}/opening`, { method: 'PATCH', body: { openingAmount: Number(fixing || 0) } });
                setFixing(null);
                onChange();
              } catch (err) {
                setError(err instanceof ApiProblem ? err.message : 'Error inesperado');
              }
              setBusy(false);
            }}
          >
            <p className="muted">Queda registrado quién lo cambió, el valor anterior y el nuevo.</p>
            <label>
              Efectivo inicial (₲)
              <MoneyInput value={fixing} onChange={setFixing} />
            </label>
            <button type="submit" className="primary" disabled={busy}>
              Guardar
            </button>
          </form>
        </Dialog>
      )}
      <h3>Cerrar turno</h3>
      <p className="muted">Cuente el efectivo de la caja y escriba el total. El sistema compara con lo que debería haber.</p>
      <label>
        Efectivo contado (₲)
        <MoneyInput value={amount} onChange={setAmount} />
      </label>
      {amount !== '' && (
        <p className={counted.balanced ? 'good' : 'bad'} role="status">
          {counted.text}
          {counted.suspicious && '. Revise el conteo antes de cerrar.'}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="primary" disabled={busy || amount === ''} onClick={() => setConfirming(true)}>
        Cerrar turno
      </button>
      {confirming && (
        <Confirm
          onClose={() => setConfirming(false)}
          spec={{
            title: 'Cerrar el turno de caja',
            label: 'Cerrar turno',
            danger: true,
            body: (
              <>
                <dl className="sum">
                  <div>
                    <dt>Efectivo contado</dt>
                    <dd>{gs(Number(amount))}</dd>
                  </div>
                  <div>
                    <dt>Efectivo que debería haber</dt>
                    <dd>{gs(shift.expectedCash)}</dd>
                  </div>
                  <div className={counted.balanced ? 'good' : 'bad'}>
                    <dt>Diferencia</dt>
                    <dd>{counted.text}</dd>
                  </div>
                </dl>
                <p className="muted">El cierre queda registrado y no se puede deshacer. Para vender de nuevo hay que abrir otro turno.</p>
              </>
            ),
            onConfirm: async () => {
              setReport(await api<Report>('/v1/shifts/close', { body: { declaredAmount: Number(amount) } }));
              setAmount('');
              onChange();
            },
          }}
        />
      )}
    </section>
  );
}

function Totals({ s, plate }: { s: ShiftSummary; plate?: boolean }) {
  return (
    <>
      <dl className="sum">
        <div>
          <dt>Efectivo inicial</dt>
          <dd>{gs(s.openingAmount)}</dd>
        </div>
        {Object.entries(s.byMethod).map(([m, v]) => (
          <div key={m}>
            <dt>Ventas · {METHOD[m] ?? m}</dt>
            <dd>{gs(v)}</dd>
          </div>
        ))}
        {Object.entries(s.refunds).map(([m, v]) => (
          <div key={m}>
            <dt>Devoluciones · {METHOD[m] ?? m}</dt>
            <dd>−{gs(v)}</dd>
          </div>
        ))}
        {!plate && (
          <div className="strong">
            <dt>Efectivo que debería haber</dt>
            <dd>{gs(s.expectedCash)}</dd>
          </div>
        )}
      </dl>
      {plate && (
        <section className="total-plate" aria-label="Efectivo que debería haber en la caja">
          <p className="total-label">Efectivo que debería haber</p>
          <p className="total">{gs(s.expectedCash)}</p>
        </section>
      )}
    </>
  );
}
