import type { Permission } from '@acceso/contracts';
import { useEffect, useState } from 'react';
import { Confirm } from '../components/Confirm';
import { Dialog } from '../components/Dialog';
import { LoadError } from '../components/LoadError';
import { MoneyInput } from '../components/MoneyInput';
import { Skeleton } from '../components/Skeleton';
import { ApiProblem, api, gs, type ShiftSummary, when } from '../lib/api';

interface Report extends ShiftSummary {
  declaredAmount: number;
  difference: number;
  physicalSold: number;
  physicalPending: number;
}

const METHOD: Record<string, string> = { cash: 'Efectivo', pos: 'Tarjeta', transfer: 'Transferencia', courtesy: 'Cortesías' };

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
  const [forAll, setForAll] = useState(false);
  const [standardFailed, setStandardFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Corrección del efectivo inicial del turno abierto (solo administrador). Valor en edición, o null si no se está editando.
  const [fixing, setFixing] = useState<string | null>(null);
  const [fixError, setFixError] = useState('');
  const needsStandard = shift === null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` solo sirve para volver a pedirlo
  useEffect(() => {
    if (!needsStandard) return;
    setStandardFailed(false);
    api<{ openingAmount: number }>('/v1/shifts/opening-default').then(
      (r) => {
        setStandard(r.openingAmount);
        setAmount((a) => (isAdmin && a === '' ? String(r.openingAmount) : a));
      },
      () => setStandardFailed(true),
    );
  }, [needsStandard, isAdmin, attempt]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setAmount('');
      onChange();
    } catch (e) {
      setError(e instanceof ApiProblem ? e.message : 'Algo falló. Intente de nuevo; si se repite, avise al administrador.');
    }
    setBusy(false);
  }

  if (shift === undefined) return <Skeleton />;

  if (report) {
    const diff = report.difference;
    return (
      <section className="panel narrow stack">
        <h2>Turno cerrado</h2>
        <p className={`cash-result ${diff === 0 ? 'good' : 'bad'}`} role="status">
          {diff === 0 ? 'Caja cuadrada' : `${diff > 0 ? 'Sobra' : 'Falta'} ${gs(Math.abs(diff))}`}
        </p>
        {diff !== 0 && <p>Avise a su supervisor antes de entregar la caja.</p>}
        <dl className="sum">
          <div>
            <dt>Contado</dt>
            <dd>{gs(report.declaredAmount)}</dd>
          </div>
          <div>
            <dt>Debía haber</dt>
            <dd>{gs(report.expectedCash)}</dd>
          </div>
          {report.physicalPending > 0 && (
            <div className="bad">
              <dt>Entradas físicas sin rendir</dt>
              <dd>{report.physicalPending}</dd>
            </div>
          )}
        </dl>
        <details className="more">
          <summary>Ver detalle</summary>
          <Totals s={report} cash />
          <dl className="sum">
            <div>
              <dt>Entradas físicas vendidas</dt>
              <dd>{report.physicalSold}</dd>
            </div>
          </dl>
        </details>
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
      <form
        className="panel narrow stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (isAdmin && forAll) await api('/v1/admin/opening-default', { method: 'PUT', body: { openingAmount: Number(amount) } });
            await api('/v1/shifts/open', { body: isAdmin ? { openingAmount: Number(amount) } : {} });
          });
        }}
      >
        <h2>Abrir turno</h2>
        {isAdmin ? (
          <>
            <label>
              Efectivo inicial (Gs.)
              <MoneyInput value={amount} onChange={setAmount} placeholder="0" />
            </label>
            <label className="check">
              <input type="checkbox" checked={forAll} onChange={(e) => setForAll(e.target.checked)} />
              Usar este monto para todos
            </label>
          </>
        ) : standardFailed ? (
          <div className="row">
            <p className="error" role="alert">
              No se pudo consultar el efectivo inicial.
            </p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Reintentar
            </button>
          </div>
        ) : (
          <dl className="sum">
            <div>
              <dt>Efectivo inicial</dt>
              <dd>{standard === undefined ? '…' : gs(standard)}</dd>
            </div>
          </dl>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary big" disabled={busy || (isAdmin ? amount === '' : standard === undefined)}>
          Abrir turno
        </button>
      </form>
    );
  }

  // Conteo a ciegas: quien cierra escribe lo que contó; lo que debía haber se muestra recién en el reporte.
  return (
    <section className="panel narrow stack">
      <div>
        <h2>Cerrar turno</h2>
        <p className="muted">Abierto: {when(shift.openedAt)}</p>
      </div>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          setConfirming(true);
        }}
      >
        <label>
          Efectivo contado (Gs.)
          <MoneyInput value={amount} onChange={setAmount} />
        </label>
        <button type="submit" className="primary big" disabled={busy || amount === ''}>
          Cerrar turno
        </button>
      </form>
      <details className="more">
        <summary>Ver resumen del turno</summary>
        <Totals s={shift} cash={isAdmin} />
        {isAdmin && (
          <button
            type="button"
            className="ghost small start"
            onClick={() => {
              setFixError('');
              setFixing(String(shift.openingAmount));
            }}
          >
            Corregir efectivo inicial
          </button>
        )}
      </details>
      {fixing !== null && (
        <Dialog title="Corregir efectivo inicial" onClose={() => setFixing(null)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setFixError('');
              try {
                await api(`/v1/shifts/${shift.shiftId}/opening`, { method: 'PATCH', body: { openingAmount: Number(fixing) } });
                setFixing(null);
                onChange();
              } catch (err) {
                setFixError(
                  err instanceof ApiProblem ? err.message : 'Algo falló. Intente de nuevo; si se repite, avise al administrador.',
                );
              }
              setBusy(false);
            }}
          >
            <label>
              Efectivo inicial (Gs.)
              <MoneyInput value={fixing} onChange={setFixing} />
            </label>
            <p className="muted">El cambio queda registrado con su nombre.</p>
            {fixError && (
              <p className="error" role="alert">
                {fixError}
              </p>
            )}
            <div className="row">
              <button type="submit" className="primary" disabled={busy || fixing === ''}>
                Guardar
              </button>
              <button type="button" onClick={() => setFixing(null)}>
                Cancelar
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {confirming && (
        <Confirm
          onClose={() => setConfirming(false)}
          spec={{
            title: 'Cerrar turno',
            label: 'Cerrar turno',
            danger: true,
            body: (
              <>
                <p className="cash-result">Contó {gs(Number(amount))}</p>
                <p className="muted">Después de cerrar no se puede cambiar.</p>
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

/** Movimientos del turno. Sin `cash` no se muestra nada que permita calcular cuánto efectivo debería haber. */
function Totals({ s, cash }: { s: ShiftSummary; cash: boolean }) {
  const visible = ([method]: [string, number]) => cash || method !== 'cash';
  return (
    <dl className="sum">
      <div>
        <dt>Efectivo inicial</dt>
        <dd>{gs(s.openingAmount)}</dd>
      </div>
      {Object.entries(s.byMethod)
        .filter(visible)
        .map(([m, v]) => (
          <div key={m}>
            <dt>Ventas · {METHOD[m] ?? m}</dt>
            <dd>{gs(v)}</dd>
          </div>
        ))}
      {Object.entries(s.refunds)
        .filter(visible)
        .map(([m, v]) => (
          <div key={m}>
            <dt>Devoluciones · {METHOD[m] ?? m}</dt>
            <dd>−{gs(v)}</dd>
          </div>
        ))}
      {cash && (
        <div className="strong">
          <dt>Efectivo que debería haber</dt>
          <dd>{gs(s.expectedCash)}</dd>
        </div>
      )}
    </dl>
  );
}
