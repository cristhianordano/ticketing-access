import type { Permission } from '@acceso/contracts';
import { SectorPlate } from '@acceso/design/SectorPlate';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { ShareTicket } from '../components/ShareTicket';
import { TicketSheet } from '../components/TicketSheet';
import { ApiProblem, api, errText, gs, type PrintableTicket } from '../lib/api';
import { shortDate, shortWhen } from '../lib/dates';

interface Hit {
  ticketId: string;
  orderId: string;
  holderName: string;
  holderDocument: string;
  sectorName: string;
  status: 'issued' | 'void';
  revision: number;
  enteredAt: string | null;
  enteredGate: string | null;
  eventName: string;
  requireHolderName: boolean;
  requireHolderDocument: boolean;
  startsAt: string | null;
  price: number;
  paperNumber: number | null;
}
type Action = { kind: 'reissue' | 'rename' | 'void'; hit: Hit };

export function Support({ permissions, initial = '', onUsed }: { permissions: Permission[]; initial?: string; onUsed?: () => void }) {
  const [q, setQ] = useState(initial);
  const [hits, setHits] = useState<Hit[]>();
  const [error, setError] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [searching, setSearching] = useState(false);
  const latest = useRef(0);
  const canVoid = permissions.includes('ticket.void');
  const canRename = permissions.includes('ticket.rename');
  // Tres letras como mínimo; un número de entrada de papel puede ser más corto.
  const enough = q.trim().length >= 3 || /^\d+$/.test(q.trim());

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (!enough) return;
    // Solo cuenta la última búsqueda, y mientras tanto no queda nada de la anterior sobre lo que actuar.
    const turn = ++latest.current;
    setError('');
    setHits(undefined);
    setSearching(true);
    try {
      const found = (await api<{ tickets: Hit[] }>(`/v1/tickets/search?q=${encodeURIComponent(q.trim())}`, { timeoutMs: 15_000 })).tickets;
      // Primero las que todavía se pueden tocar; al final las usadas y anuladas.
      const spent = (h: Hit) => (h.status === 'void' || h.enteredAt ? 1 : 0);
      if (turn === latest.current) setHits(found.sort((a, b) => spent(a) - spent(b)));
    } catch (err) {
      if (turn === latest.current) setError(errText(err));
    }
    if (turn === latest.current) setSearching(false);
  }

  // Si se llegó desde una alerta, se busca sin tener que tocar nada.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al abrir la pantalla
  useEffect(() => {
    if (!initial) return;
    void search();
    onUsed?.();
  }, []);

  return (
    <section className="stack">
      <form className="panel row" onSubmit={search}>
        <label className="grow">
          Cédula, nombre o n.º de entrada
          {/* biome-ignore lint/a11y/noAutofocus: es la única acción de la pantalla; el operario empieza a escribir directo */}
          <input type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" autoFocus />
        </label>
        <button type="submit" className="primary" disabled={searching || !enough}>
          {searching ? 'Buscando…' : 'Buscar'}
        </button>
      </form>
      {q.trim().length > 0 && !enough && <p className="muted">Escriba al menos 3 caracteres.</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className={hits?.length ? 'muted' : 'sr-only'} role="status">
        {hits?.length
          ? `${hits.length} ${hits.length === 1 ? 'entrada' : 'entradas'}${hits.length === 50 ? ' o más: busque por cédula' : ''}`
          : ''}
      </p>
      {hits && hits.length === 0 && <p className="panel">No aparece. Pruebe con la cédula o el n.º impreso en la entrada.</p>}
      {hits && hits.length > 0 && (
        <ul className="results">
          {hits.map((h) => {
            const locked =
              h.status === 'void'
                ? 'Anulada'
                : h.enteredAt
                  ? `Ingresó ${shortWhen(h.enteredAt)}${h.enteredGate ? ` · ${h.enteredGate}` : ''}`
                  : '';
            return (
              <li key={h.ticketId} className="panel hit">
                <div className="hit-top">
                  <SectorPlate name={h.sectorName} size="sm" />
                  <div className="hit-body">
                    <strong>{h.holderName || 'Sin nombre'}</strong>
                    <div>
                      {h.sectorName}
                      {h.holderDocument && (
                        <>
                          {' · doc. '}
                          <strong>{h.holderDocument}</strong>
                        </>
                      )}
                    </div>
                    <div className="muted">
                      {h.eventName}
                      {h.startsAt ? ` · ${shortDate(h.startsAt)}` : ''}
                    </div>
                    <div className="muted">
                      N.º {h.paperNumber === null ? h.ticketId.slice(-8) : `${String(h.paperNumber).padStart(5, '0')} (papel)`}
                      {h.revision > 0 ? ` · reimpresa ${h.revision}×` : ''}
                    </div>
                  </div>
                </div>
                {locked ? (
                  <p className={`hit-locked ${h.status === 'void' ? 'bad' : 'warn'}`}>{locked}</p>
                ) : (
                  <div className="hit-actions">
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
          canConfirm={permissions.includes('sale.confirm_identity')}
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

function ActionDialog({ action, canConfirm, onClose }: { action: Action; canConfirm: boolean; onClose: () => void }) {
  const { kind, hit } = action;
  const [reason, setReason] = useState('');
  const [document, setDocument] = useState('');
  const [name, setName] = useState('');
  const [refund, setRefund] = useState<'' | 'cash' | 'pos' | 'transfer'>('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [result, setResult] = useState<{ tickets?: PrintableTicket[]; voided?: boolean; refunded?: number }>();

  // Devolver en efectivo no puede salir de una caja que no lo tiene sin que se avise.
  const [cash, setCash] = useState<number>();
  useEffect(() => {
    if (!reviewing || refund !== 'cash') return;
    api<{ shift: { expectedCash: number } | null }>('/v1/shifts/current').then(
      (r) => setCash(r.shift?.expectedCash),
      () => {},
    );
  }, [reviewing, refund]);

  async function submit(e: React.FormEvent, confirmIdentity = false) {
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
          await api(`/v1/tickets/${hit.ticketId}/rename`, {
            body: { holder: { name: name.trim(), document: document.trim() }, reason, ...(confirmIdentity && { confirmIdentity: true }) },
          }),
        );
      if (kind === 'void') {
        const done = await api<{ refunded: number }>(`/v1/tickets/${hit.ticketId}/void`, {
          body: { reason, ...(refund ? { refund: { method: refund, ...(reference.trim() ? { reference: reference.trim() } : {}) } } : {}) },
        });
        setResult({ voided: true, refunded: done.refunded });
      }
    } catch (err) {
      setError(errText(err));
      setConflict(err instanceof ApiProblem && err.code === 'IDENTITY_CONFLICT' && canConfirm);
      setReviewing(false);
    }
    setBusy(false);
  }

  const title = { reissue: 'Reimprimir entrada', rename: 'Cambiar nombre', void: 'Anular entrada' }[kind];

  if (result?.tickets) {
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="success-line" role="status">
          Listo. Entregue la nueva: la anterior ya no sirve.
        </p>
        <div className="row dialog-actions">
          {result.tickets[0] && <ShareTicket ticket={result.tickets[0]} />}
          <button type="button" onClick={() => window.print()}>
            Imprimir
          </button>
          <button type="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
        <TicketSheet tickets={result.tickets} />
      </Dialog>
    );
  }
  if (result?.voided) {
    return (
      <Dialog title={title} onClose={onClose}>
        <div className="stack" key="anulada">
          <p className="success-line" role="status">
            Entrada anulada.
          </p>
          {result.refunded ? (
            <p className="cash-result">
              {refund === 'cash' ? 'Devuelva' : 'Devolución registrada:'} {gs(result.refunded)}
            </p>
          ) : null}
          <button type="button" className="primary" onClick={onClose} data-autofocus ref={(b) => b?.focus()}>
            Listo
          </button>
        </div>
      </Dialog>
    );
  }

  const anonymous = !hit.holderDocument;
  const who = anonymous ? `Sin nombre · ${hit.sectorName}` : `${hit.holderName} · doc. ${hit.holderDocument} · ${hit.sectorName}`;
  if (kind === 'void' && reviewing) {
    const REFUND = {
      '': 'No se devuelve',
      cash: `${gs(hit.price)} en efectivo, de su caja`,
      pos: `${gs(hit.price)} por tarjeta (POS)`,
      transfer: `${gs(hit.price)} por transferencia`,
    };
    return (
      <Dialog title="Confirmar anulación" onClose={onClose} locked={busy}>
        <form className="stack" onSubmit={submit} key="revisar">
          <dl className="sum sum-stack">
            <div>
              <dt>Entrada</dt>
              <dd>{who}</dd>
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
          {refund === 'cash' && cash !== undefined && cash < hit.price && (
            <p className="error" role="alert">
              En su caja debería haber {gs(cash)}: quedaría en negativo. Pida efectivo o devuelva por otro medio.
            </p>
          )}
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
            <button type="button" autoFocus onClick={() => setReviewing(false)} disabled={busy}>
              Volver
            </button>
          </div>
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog title={title} onClose={onClose} locked={busy}>
      <form className="stack" onSubmit={submit} key="datos">
        <p>
          <strong>{who}</strong>
        </p>
        {kind === 'reissue' && anonymous && (
          <p className="muted">No tiene titular: compruebe que sea quien la compró. Solo la reimprime un supervisor.</p>
        )}
        {kind === 'reissue' && !anonymous && (
          <label>
            Documento del titular (compruébelo en persona)
            <input
              value={document}
              onChange={(e) => setDocument(e.target.value)}
              inputMode={/[a-z]/i.test(hit.holderDocument) ? 'text' : 'numeric'}
              required
              autoComplete="off"
            />
          </label>
        )}
        {kind === 'rename' && (
          <div className="two">
            <label>
              Nuevo nombre{hit.requireHolderName ? '' : ' (opcional)'}
              <input value={name} onChange={(e) => setName(e.target.value)} required={hit.requireHolderName} autoComplete="off" />
            </label>
            <label>
              Nuevo documento{hit.requireHolderDocument ? '' : ' (opcional)'}
              <input
                value={document}
                onChange={(e) => setDocument(e.target.value)}
                required={hit.requireHolderDocument}
                autoComplete="off"
              />
            </label>
          </div>
        )}
        {kind === 'void' && (
          <>
            <label>
              Devolver el dinero
              <select value={refund} onChange={(e) => setRefund(e.target.value as typeof refund)}>
                <option value="">No devolver (solo anular)</option>
                <option value="cash">{gs(hit.price)} en efectivo (de mi caja)</option>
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
        {kind !== 'void' && <p className="muted">El QR actual dejará de servir.</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="submit" className={kind === 'void' ? 'danger' : 'primary'} disabled={busy}>
            {busy ? 'Procesando…' : kind === 'void' ? 'Revisar anulación' : title}
          </button>
          {conflict && (
            <button type="button" className="danger" disabled={busy} onClick={(e) => submit(e, true)}>
              Confirmar y guardar
            </button>
          )}
          <button type="button" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
        </div>
      </form>
    </Dialog>
  );
}
