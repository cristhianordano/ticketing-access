import type { Permission } from '@acceso/contracts';
import { SectorPlate } from '@acceso/design/SectorPlate';
import { useState } from 'react';
import { Dialog } from '../components/Dialog';
import { TicketSheet } from '../components/TicketSheet';
import { ApiProblem, api, type PrintableTicket, when } from '../lib/api';

interface Hit {
  ticketId: string;
  orderId: string;
  holderName: string;
  holderDocument: string;
  sectorName: string;
  status: 'issued' | 'void';
  revision: number;
  enteredAt: string | null;
}
type Action = { kind: 'reissue' | 'rename' | 'void'; hit: Hit };

export function Support({ permissions }: { permissions: Permission[] }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>();
  const [error, setError] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const canVoid = permissions.includes('ticket.void');
  const canRename = permissions.includes('ticket.rename');

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    setError('');
    try {
      setHits((await api<{ tickets: Hit[] }>(`/v1/tickets/search?q=${encodeURIComponent(q.trim())}`)).tickets);
    } catch (err) {
      setError(err instanceof ApiProblem ? err.message : 'Error inesperado');
    }
  }

  return (
    <section className="stack">
      <form className="panel row" onSubmit={search}>
        <label className="grow">
          Documento, nombre, n.º de entrada u orden
          {/* biome-ignore lint/a11y/noAutofocus: es la única acción de la pantalla; el operario empieza a escribir directo */}
          <input value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" autoFocus />
        </label>
        <button type="submit" className="primary" disabled={q.trim().length < 3}>
          Buscar
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {hits && hits.length === 0 && <p className="panel muted">No se encontró ninguna entrada.</p>}
      {hits && hits.length > 0 && (
        <ul className="results">
          {hits.map((h) => {
            const locked = h.status === 'void' ? 'Anulada' : h.enteredAt ? `Ingresó ${when(h.enteredAt)}` : '';
            return (
              <li key={h.ticketId} className="panel hit">
                <SectorPlate name={h.sectorName} size="lg" />
                <div className="hit-body">
                  <strong>{h.holderName}</strong>{' '}
                  <span className="muted">
                    · doc. {h.holderDocument} · {h.sectorName}
                  </span>
                  <div className="muted">
                    N.º {h.ticketId.slice(-8)}
                    {h.revision > 0 ? ` · reimpresa ${h.revision}×` : ''}
                  </div>
                </div>
                {locked ? (
                  <span className={`pill ${h.status === 'void' ? 'bad' : 'warn'}`}>{locked}</span>
                ) : (
                  <div className="row">
                    <button type="button" onClick={() => setAction({ kind: 'reissue', hit: h })}>
                      Reimprimir
                    </button>
                    {canRename && (
                      <button type="button" onClick={() => setAction({ kind: 'rename', hit: h })}>
                        Cambiar nombre
                      </button>
                    )}
                    {canVoid && (
                      <button type="button" className="danger" onClick={() => setAction({ kind: 'void', hit: h })}>
                        Anular
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {action && (
        <ActionDialog
          action={action}
          onClose={() => {
            setAction(null);
            void search();
          }}
        />
      )}
    </section>
  );
}

function ActionDialog({ action, onClose }: { action: Action; onClose: () => void }) {
  const { kind, hit } = action;
  const [reason, setReason] = useState('');
  const [document, setDocument] = useState('');
  const [name, setName] = useState('');
  const [refund, setRefund] = useState<'' | 'cash' | 'pos' | 'transfer'>('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [result, setResult] = useState<{ tickets?: PrintableTicket[]; voided?: boolean }>();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Anular no se deshace: primero se revisa qué se anula y qué pasa con el dinero (también con Enter en "Motivo").
    if (kind === 'void' && !reviewing) return setReviewing(true);
    setBusy(true);
    setError('');
    try {
      if (kind === 'reissue')
        setResult(await api(`/v1/tickets/${hit.ticketId}/reissue`, { body: { holderDocument: document.trim(), reason } }));
      if (kind === 'rename')
        setResult(
          await api(`/v1/tickets/${hit.ticketId}/rename`, { body: { holder: { name: name.trim(), document: document.trim() }, reason } }),
        );
      if (kind === 'void') {
        await api(`/v1/tickets/${hit.ticketId}/void`, {
          body: { reason, ...(refund ? { refund: { method: refund, ...(reference.trim() ? { reference: reference.trim() } : {}) } } : {}) },
        });
        setResult({ voided: true });
      }
    } catch (err) {
      setError(err instanceof ApiProblem ? err.message : 'Error inesperado');
      setReviewing(false);
    }
    setBusy(false);
  }

  const title = { reissue: 'Reimprimir entrada', rename: 'Cambiar nombre', void: 'Anular entrada' }[kind];

  if (result?.tickets) {
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="success-line">Listo. El QR anterior ya no sirve en ninguna puerta.</p>
        <TicketSheet tickets={result.tickets} />
        <div className="row">
          <button type="button" className="primary" onClick={() => window.print()}>
            Imprimir
          </button>
          <button type="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </Dialog>
    );
  }
  if (result?.voided) {
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="success-line">Entrada anulada{refund ? ' y devolución registrada' : ''}.</p>
        <button type="button" className="primary" onClick={onClose}>
          Cerrar
        </button>
      </Dialog>
    );
  }

  if (kind === 'void' && reviewing) {
    const REFUND = {
      '': 'No se devuelve dinero',
      cash: 'En efectivo: sale de su caja',
      pos: 'Por tarjeta (POS)',
      transfer: 'Por transferencia',
    };
    return (
      <Dialog title="Confirmar anulación" onClose={onClose}>
        <form className="stack" onSubmit={submit}>
          <dl className="sum">
            <div>
              <dt>Entrada</dt>
              <dd>
                {hit.holderName} · doc. {hit.holderDocument} · {hit.sectorName}
              </dd>
            </div>
            <div>
              <dt>Motivo</dt>
              <dd>{reason}</dd>
            </div>
            <div>
              <dt>Dinero</dt>
              <dd>
                {REFUND[refund]}
                {reference.trim() && ` · op. ${reference.trim()}`}
              </dd>
            </div>
          </dl>
          <p className="muted">No se puede deshacer: el QR deja de valer en todas las puertas.</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row">
            <button type="submit" className="danger" disabled={busy}>
              {busy ? 'Anulando…' : 'Anular entrada'}
            </button>
            {/* biome-ignore lint/a11y/noAutofocus: en una acción irreversible, el foco inicial va a la salida segura */}
            <button type="button" autoFocus onClick={() => setReviewing(false)}>
              Volver
            </button>
          </div>
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog title={title} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p>
          <strong>{hit.holderName}</strong>{' '}
          <span className="muted">
            · doc. {hit.holderDocument} · {hit.sectorName}
          </span>
        </p>
        {kind === 'reissue' && (
          <label>
            Documento del titular (compruébelo en persona)
            <input value={document} onChange={(e) => setDocument(e.target.value)} inputMode="numeric" required autoComplete="off" />
          </label>
        )}
        {kind === 'rename' && (
          <div className="two">
            <label>
              Nuevo nombre
              <input value={name} onChange={(e) => setName(e.target.value)} required autoComplete="off" />
            </label>
            <label>
              Nuevo documento
              <input value={document} onChange={(e) => setDocument(e.target.value)} required inputMode="numeric" autoComplete="off" />
            </label>
          </div>
        )}
        {kind === 'void' && (
          <>
            <label>
              Devolver el dinero
              <select value={refund} onChange={(e) => setRefund(e.target.value as typeof refund)}>
                <option value="">No devolver (solo anular)</option>
                <option value="cash">En efectivo (sale de mi caja)</option>
                <option value="pos">Por tarjeta (POS)</option>
                <option value="transfer">Por transferencia</option>
              </select>
            </label>
            {(refund === 'pos' || refund === 'transfer') && (
              <label>
                N.º de operación
                <input value={reference} onChange={(e) => setReference(e.target.value)} required autoComplete="off" />
              </label>
            )}
          </>
        )}
        <label>
          Motivo
          <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} autoComplete="off" />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="submit" className={kind === 'void' ? 'danger' : 'primary'} disabled={busy}>
            {busy ? 'Procesando…' : kind === 'void' ? 'Revisar anulación' : title}
          </button>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </Dialog>
  );
}
