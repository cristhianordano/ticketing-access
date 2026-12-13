import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthError, NetworkError } from '../core/api';
import type { Alert, LocalTicket } from '../core/db';
import { type Gate, type GateResult, REVIEW_TITLE, type Tone } from '../core/gate';
import { db } from '../core/session';
import { fault, feedback, unlockAudio } from '../lib/feedback';
import { useCamera } from '../lib/useCamera';

const SYNC_EVERY_MS = 3000;
const SAME_CODE_MS = 3000;

type Panel = null | 'search' | 'alerts' | 'help' | 'leave';

export function Scanner({
  gate,
  onAuthLost,
  onReconfigure,
  onLock,
}: {
  gate: Gate;
  onAuthLost: () => void;
  onReconfigure: () => void;
  onLock: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [result, setResult] = useState<GateResult | null>(null);
  const [stats, setStats] = useState({ pending: 0, alerts: 0, alertsTotal: 0, enteredHere: 0 });
  const [online, setOnline] = useState(true);
  /** Hora del primer fallo seguido de sincronización; null mientras hay conexión. */
  const [offlineSince, setOfflineSince] = useState<Date | null>(null);
  const failures = useRef(0);
  const [panel, setPanel] = useState<Panel>(null);
  const busy = useRef(false);
  const last = useRef({ code: '', at: 0 });
  /** Con una hoja abierta o un documento por revisar no se lee nada: el resultado no se vería. */
  const paused = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cfg = gate.config;

  const mustConfirm = result?.title === REVIEW_TITLE;
  paused.current = panel !== null || mustConfirm;
  // Escape cierra la hoja abierta.
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPanel(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  const [reading, setReading] = useState(0);
  const [checking, setChecking] = useState(false);
  /** Registrar el rechazo del documento falló: la pantalla de revisión se queda para reintentar. */
  const [mismatchFailed, setMismatchFailed] = useState(false);
  // Un documento por revisar sobrevive a una recarga o a un bloqueo: la entrada ya quedó aceptada.
  useEffect(() => {
    void db.getMeta<GateResult>('review').then((r) => r && setResult(r));
  }, []);
  const close = () => {
    void db.meta.delete('review');
    setResult(null);
  };
  const show = useCallback((r: GateResult) => {
    void (r.title === REVIEW_TITLE ? db.setMeta('review', r) : db.meta.delete('review'));
    // Una falla del sistema suena distinto: con el mismo tono que un aviso parecería "mire y decida".
    if (r.code === 'error') fault();
    else feedback(r.tone);
    setMismatchFailed(false);
    setResult(r);
    setReading((n) => n + 1);
    clearTimeout(hideTimer.current);
    // Solo "PASE" se va solo. Lo demás queda hasta un toque o el siguiente QR: el operario no pierde el motivo.
    if (r.tone === 'ok') hideTimer.current = setTimeout(() => setResult(null), 1800);
  }, []);

  const alertsSeen = useRef<number>(undefined);
  const refresh = useCallback(async () => {
    const next = await gate.stats();
    // Un aviso nuevo (entró dos veces, pasó sin valer) suena: el operario mira la cámara, no la barra.
    if (alertsSeen.current !== undefined && next.alerts > alertsSeen.current) feedback('bad');
    alertsSeen.current = next.alerts;
    setStats(next);
  }, [gate]);

  const guarded = useCallback(
    async (fn: () => Promise<GateResult>) => {
      try {
        show(await fn());
      } catch (e) {
        if (e instanceof AuthError) return onAuthLost();
        // Texto fijo por causa: el mensaje técnico del servidor no le sirve al operario y parece un rechazo del QR.
        const detail =
          e instanceof NetworkError
            ? 'Esto necesita internet.\nLos QR se siguen validando en el celular.'
            : 'No se pudo validar esta lectura.\nEscanee de nuevo; si sigue, use Buscar o llame al supervisor.';
        show({ tone: 'warn', code: 'error', title: 'NO SE PUDO VALIDAR', detail, offline: false });
      }
      void refresh();
    },
    [show, refresh, onAuthLost],
  );

  /** El rechazo se anota en el celular: si falla, la entrada sigue aceptada y la revisión no se pierde. */
  const rejectDocument = async (r: GateResult) => {
    try {
      show(await gate.mismatch(r));
    } catch (e) {
      if (e instanceof AuthError) return onAuthLost();
      // Sin sonido, quien mira a la persona y no al celular no se entera de que no quedó registrado.
      fault();
      setMismatchFailed(true);
      return;
    }
    void gate.sync().catch(() => {});
    void refresh();
  };

  const onCode = useCallback(
    async (code: string) => {
      const now = Date.now();
      // Mientras se valida un QR no se lee otro, y el mismo QR no se repite por tenerlo delante de la cámara.
      // El plazo cuenta desde la última vez que se vio, así que dejarlo delante no vuelve a leerlo.
      if (last.current.code === code && now - last.current.at < SAME_CODE_MS) {
        last.current.at = now;
        return;
      }
      if (busy.current || paused.current) return;
      busy.current = true;
      last.current = { code, at: now };
      setResult((r) => (r?.title === REVIEW_TITLE ? r : null));
      setChecking(true);
      await guarded(() => gate.scan(code));
      setChecking(false);
      busy.current = false;
    },
    [gate, guarded],
  );

  const { error, torch, toggleTorch, retry } = useCamera(video, onCode);

  // Sincronización continua: sube lo pendiente y baja los cambios cada pocos segundos.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        await gate.sync();
        failures.current = 0;
        setOnline(true);
        setOfflineSince(null);
      } catch (e) {
        if (e instanceof AuthError) return onAuthLost();
        // Un solo fallo no cambia el estado: con red floja el indicador parpadearía cada 3 s.
        failures.current += 1;
        if (failures.current >= 2) {
          setOnline(false);
          setOfflineSince((d) => d ?? new Date());
        }
      }
      await refresh();
      if (!stop) timer = setTimeout(tick, SYNC_EVERY_MS);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [gate, refresh, onAuthLost]);

  return (
    <main className="scanner">
      <video ref={video} className="video" playsInline muted />
      <div className="frame" aria-hidden="true" />
      {!error && !result && !checking && <p className="aim">Apunte al QR de la entrada</p>}
      {checking && (
        <p className="checking" role="status">
          Validando…
        </p>
      )}

      <header className="bar">
        <div className="bar-top">
          <h1>
            {cfg?.checkpointName}
            <span>{cfg?.eventName}</span>
          </h1>
          <div className="bar-actions">
            <button type="button" className="bar-change" onClick={() => setPanel('help')}>
              Ayuda
            </button>
            <button type="button" className="bar-change" onClick={() => setPanel('leave')}>
              Cambiar puerta
            </button>
          </div>
        </div>
        <div className="pills">
          <span className={`pill ${online ? 'good' : 'warn'}`}>
            {online
              ? 'En línea'
              : `Sin conexión${offlineSince ? ` desde ${offlineSince.toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : ''}`}
          </span>
          {stats.pending > 0 && <span className="pill warn">{stats.pending} por subir</span>}
          {stats.alertsTotal > 0 && (
            <button type="button" className={stats.alerts ? 'pill bad' : 'pill'} onClick={() => setPanel('alerts')}>
              {stats.alerts ? `${stats.alerts} aviso${stats.alerts > 1 ? 's' : ''}` : 'Avisos'}
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="camera-error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={retry}>
            Reintentar
          </button>
          <button type="button" onClick={() => setPanel('search')}>
            Buscar por nombre o cédula
          </button>
        </div>
      )}

      <footer className="dock">
        <button type="button" onClick={() => setPanel('search')}>
          Buscar
        </button>
        <div className="count" title="Ingresos registrados por este celular en esta puerta">
          <strong>{stats.enteredHere}</strong>
          <span>en este celular</span>
        </div>
        {torch.supported ? (
          <button type="button" aria-pressed={torch.on} onClick={toggleTorch}>
            {torch.on ? 'Apagar luz' : 'Luz'}
          </button>
        ) : (
          <span />
        )}
      </footer>

      {result && (
        <ResultOverlay
          // Cada lectura es un aviso nuevo, aunque repita el motivo anterior.
          key={reading}
          r={result}
          onClose={close}
          failed={mismatchFailed}
          onMismatch={() => void rejectDocument(result)}
        />
      )}
      {panel === 'help' && <Help onClose={() => setPanel(null)} onLock={onLock} />}
      {panel === 'leave' && <Leave pending={stats.pending} onStay={() => setPanel(null)} onLeave={onReconfigure} />}
      {panel === 'search' && (
        <Search
          gate={gate}
          online={online}
          onClose={() => setPanel(null)}
          onPick={(id) => {
            setPanel(null);
            void guarded(() => gate.manual(id));
          }}
        />
      )}
      {panel === 'alerts' && (
        <Alerts
          gate={gate}
          onClose={() => {
            setPanel(null);
            void refresh();
          }}
        />
      )}
    </main>
  );
}

function ResultOverlay({
  r,
  failed,
  onClose,
  onMismatch,
}: {
  r: GateResult;
  failed: boolean;
  onClose: () => void;
  onMismatch: () => void;
}) {
  // 'No coincide' deja a la persona afuera y no se deshace: pide un segundo toque.
  const [sure, setSure] = useState(false);
  const body = (
    <>
      {r.sector && <SectorPlate name={r.sector} size="xl" />}
      <span className="result-title">{r.title}</span>
      {r.holder && <span className="result-holder">{r.holder}</span>}
      {r.sector && <span className="result-detail">{r.sector}</span>}
      {r.verifyDocument ? (
        <span className="doc-check">
          Termina en <strong>{r.verifyDocument}</strong>
        </span>
      ) : null}
      {r.detail && <span className="result-detail">{r.detail}</span>}
      {r.offline && <span className="tag">Validado en el celular</span>}
    </>
  );
  // Revisar el documento pide una respuesta: son dos botones, no "toque en cualquier parte".
  if (r.title === REVIEW_TITLE) {
    // Una venta posterior a la descarga no trae el documento: no se puede pedir que "coincida" con nada.
    const blind = !r.verifyDocument;
    return (
      <div className={`result ${r.tone}`} role="alertdialog" aria-label="Revise documento">
        {body}
        {blind && <span className="result-detail">{'Sin datos para comparar.\nPida la entrada y el documento.'}</span>}
        {failed && <span className="result-detail">{'No se pudo registrar el rechazo.\nToque de nuevo; la persona no pasa.'}</span>}
        <div className="doc-answer">
          <button type="button" className="no" onClick={() => (sure ? onMismatch() : setSure(true))}>
            {sure ? 'Confirmar: no pasa' : blind ? 'No pasa' : 'No coincide'}
          </button>
          <button type="button" className="yes" onClick={onClose}>
            {blind ? 'Dejar pasar' : 'Coincide'}
          </button>
        </div>
      </div>
    );
  }
  return (
    <button type="button" className={`result ${r.code === 'error' ? 'fault' : r.tone}`} onClick={onClose} aria-live="assertive">
      {body}
      {r.tone !== 'ok' && <span className="result-next">Toque para seguir</span>}
    </button>
  );
}

const GUIDE: { key: string; name: string; text: string; play: () => void }[] = [
  { key: 'ok', name: 'Verde', text: 'Deje pasar.', play: () => feedback('ok') },
  {
    key: 'warn',
    name: 'Amarillo',
    text: 'Mire el mensaje: pida el documento o envíe a la puerta o fecha correcta.',
    play: () => feedback('warn'),
  },
  { key: 'bad', name: 'Rojo', text: 'No la deje pasar.', play: () => feedback('bad') },
  {
    key: 'fault',
    name: 'Oscuro con marco',
    text: 'Falló el sistema, no la persona. Escanee de nuevo; si sigue, use Buscar o llame al supervisor.',
    play: fault,
  },
];

function Help({ onClose, onLock }: { onClose: () => void; onLock: () => void }) {
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Ayuda">
      <div className="sheet-head">
        <h2>Ayuda</h2>
        {/* biome-ignore lint/a11y/noAutofocus: al abrir la hoja el foco entra en ella */}
        <button type="button" autoFocus onClick={onClose}>
          Cerrar
        </button>
      </div>
      <ul className="list">
        {GUIDE.map((g) => (
          <li key={g.key}>
            <div>
              <strong>{g.name}</strong>
              <div>{g.text}</div>
            </div>
            <button
              type="button"
              className="small"
              onClick={() => {
                unlockAudio();
                g.play();
              }}
            >
              Oír
            </button>
          </li>
        ))}
      </ul>
      <p>Si el QR está dañado, use Buscar. Ante cualquier duda, llame al supervisor.</p>
      <button type="button" onClick={onLock}>
        Bloquear (cambio de turno)
      </button>
    </div>
  );
}

/** Confirmar el cambio de puerta: hoja propia, de tamaño táctil. La acción segura es la primera. */
function Leave({ pending, onStay, onLeave }: { pending: number; onStay: () => void; onLeave: () => void }) {
  return (
    <div className="sheet" role="alertdialog" aria-modal="true" aria-label="Cambiar de puerta">
      <div className="sheet-head">
        <h2>¿Cambiar de puerta?</h2>
      </div>
      <p>
        {pending > 0
          ? `Hay ${pending} sin subir. No se pierden: se suben cuando haya conexión.`
          : 'Esta puerta deja de validar en este celular.'}
      </p>
      {/* biome-ignore lint/a11y/noAutofocus: la hoja pide una decisión; el foco empieza en la salida segura */}
      <button type="button" className="primary big" autoFocus onClick={onStay}>
        Seguir en esta puerta
      </button>
      <button type="button" className="big" onClick={onLeave}>
        Cambiar de puerta
      </button>
    </div>
  );
}

function Search({
  gate,
  online,
  onClose,
  onPick,
}: {
  gate: Gate;
  online: boolean;
  onClose: () => void;
  onPick: (ticketId: string) => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ ticket: LocalTicket; entered: boolean }[]>([]);
  const [asking, setAsking] = useState('');
  const sectorName = (id: string) => gate.config?.sectorNames?.[id];
  useEffect(() => {
    let stale = false;
    setAsking('');
    gate.search(q).then((found) => !stale && setHits(found));
    return () => {
      stale = true;
    };
  }, [q, gate]);

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Buscar entrada">
      <div className="sheet-head">
        <h2>Buscar entrada</h2>
        <button type="button" onClick={onClose}>
          Cerrar
        </button>
      </div>
      <label>
        Nombre o cédula
        {/* biome-ignore lint/a11y/noAutofocus: la hoja se abre solo para escribir; en el celular abre el teclado de inmediato */}
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {!online && <p className="muted">Sin internet no se puede dejar pasar desde aquí. Llame al supervisor.</p>}
      {hits.length > 20 && <p role="status">Hay más resultados: escriba más letras.</p>}
      <ul className="list">
        {hits.slice(0, 20).map(({ ticket, entered }) => (
          <li key={ticket.id}>
            <div>
              <strong>{ticket.holderName || 'Sin nombre'}</strong>
              {(ticket.document ?? ticket.documentLast3) && (
                <span className="muted"> · {ticket.document ?? `…${ticket.documentLast3}`}</span>
              )}
              {sectorName(ticket.sectorId) && (
                <span className="with-plate">
                  <SectorPlate name={sectorName(ticket.sectorId) as string} size="sm" />
                  {sectorName(ticket.sectorId)}
                </span>
              )}
            </div>
            {ticket.status === 'void' ? (
              <span className="pill bad">Anulada</span>
            ) : entered ? (
              <span className="pill bad">Ya ingresó</span>
            ) : asking === ticket.id ? (
              <fieldset className="confirm-row">
                <legend>¿Vio el documento?</legend>
                <button type="button" onClick={() => setAsking('')}>
                  No
                </button>
                <button type="button" className="primary" onClick={() => onPick(ticket.id)}>
                  Sí, dejar pasar
                </button>
              </fieldset>
            ) : (
              <button type="button" className="primary small" disabled={!online} onClick={() => setAsking(ticket.id)}>
                Dejar pasar
              </button>
            )}
          </li>
        ))}
        {q.trim().length >= 2 && hits.length === 0 && <li className="muted">No aparece. Llame al supervisor.</li>}
      </ul>
    </div>
  );
}

function Alerts({ gate, onClose }: { gate: Gate; onClose: () => void }) {
  const [items, setItems] = useState<Alert[]>([]);
  useEffect(() => {
    gate.alertList().then((all) => setItems(all.sort((a, b) => b.at.localeCompare(a.at))));
  }, [gate]);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Avisos">
      <div className="sheet-head">
        <h2>Avisos</h2>
        {/* biome-ignore lint/a11y/noAutofocus: al abrir la hoja el foco entra en ella */}
        <button type="button" autoFocus onClick={onClose}>
          Cerrar
        </button>
      </div>
      <p className="muted">Muéstrelos a su supervisor.</p>
      <ul className="list">
        {items.map((a) => (
          <li key={a.scanId} className={a.seen ? 'seen' : undefined}>
            <div>
              <strong>{a.holder}</strong>
              <span className="muted">
                {' '}
                · {new Date(a.at).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
              </span>
              <div className="muted">{a.message}</div>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="primary"
        onClick={async () => {
          // Solo lo que estaba en pantalla: un aviso llegado con la hoja abierta sigue sin ver.
          await db.alerts.bulkUpdate(items.map((a) => ({ key: a.scanId, changes: { seen: true } })));
          onClose();
        }}
      >
        Visto
      </button>
    </div>
  );
}
