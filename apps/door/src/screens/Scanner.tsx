import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthError, NetworkError } from '../core/api';
import type { Alert, LocalTicket } from '../core/db';
import type { Gate, GateResult } from '../core/gate';
import { type Auth, db } from '../core/session';
import { feedback } from '../lib/feedback';
import { useCamera } from '../lib/useCamera';

const SYNC_EVERY_MS = 3000;
const SAME_CODE_MS = 3000;

type Panel = null | 'search' | 'alerts';

export function Scanner({
  gate,
  auth,
  onAuthLost,
  onReconfigure,
}: {
  gate: Gate;
  auth: Auth;
  onAuthLost: () => void;
  onReconfigure: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [result, setResult] = useState<GateResult | null>(null);
  const [stats, setStats] = useState({ pending: 0, alerts: 0, enteredHere: 0 });
  const [online, setOnline] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const busy = useRef(false);
  const last = useRef({ code: '', at: 0 });
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cfg = gate.config;

  const show = useCallback((r: GateResult) => {
    feedback(r.tone);
    setResult(r);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setResult(null), r.tone === 'ok' && r.verifyDocument === undefined ? 1800 : 3500); // con documento por comprobar, la pantalla dura más
  }, []);

  const refresh = useCallback(async () => setStats(await gate.stats()), [gate]);

  const guarded = useCallback(
    async (fn: () => Promise<GateResult>) => {
      try {
        show(await fn());
      } catch (e) {
        if (e instanceof AuthError) return onAuthLost();
        const detail =
          e instanceof NetworkError ? 'Se necesita conexión para esta acción' : e instanceof Error ? e.message : 'Error inesperado';
        show({ tone: 'warn', code: 'error', title: 'NO SE PUDO VALIDAR', detail, offline: false });
      }
      void refresh();
    },
    [show, refresh, onAuthLost],
  );

  const onCode = useCallback(
    async (code: string) => {
      const now = Date.now();
      // Mientras se valida un QR no se lee otro, y el mismo QR no se repite por tenerlo delante de la cámara.
      if (busy.current || (last.current.code === code && now - last.current.at < SAME_CODE_MS)) return;
      busy.current = true;
      last.current = { code, at: now };
      await guarded(() => gate.scan(code));
      busy.current = false;
    },
    [gate, guarded],
  );

  const { error, torch, toggleTorch } = useCamera(video, onCode);

  // Sincronización continua: sube lo pendiente y baja los cambios cada pocos segundos.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        await gate.sync();
        setOnline(true);
      } catch (e) {
        if (e instanceof AuthError) return onAuthLost();
        setOnline(false);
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

      <header className="bar">
        <div>
          <strong>{cfg?.checkpointName}</strong>
          <span className="muted"> · {cfg?.eventName}</span>
        </div>
        <div className="pills">
          <span className={`pill ${online ? 'good' : 'warn'}`}>{online ? 'En línea' : 'Sin conexión'}</span>
          {stats.pending > 0 && <span className="pill warn">{stats.pending} por subir</span>}
          {stats.alerts > 0 && (
            <button type="button" className="pill bad" onClick={() => setPanel('alerts')}>
              {stats.alerts} aviso{stats.alerts > 1 ? 's' : ''}
            </button>
          )}
        </div>
      </header>

      {error && (
        <p className="camera-error" role="alert">
          {error}
        </p>
      )}

      <footer className="dock">
        <button type="button" onClick={() => setPanel('search')}>
          Buscar
        </button>
        <div className="count" title="Ingresos en esta puerta">
          <strong>{stats.enteredHere}</strong>
          <span>ingresos</span>
        </div>
        {torch.supported ? (
          <button type="button" onClick={toggleTorch}>
            {torch.on ? 'Apagar luz' : 'Luz'}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="quiet"
          onClick={() => {
            if (stats.pending === 0 || confirm(`Hay ${stats.pending} escaneos sin subir. Se conservarán. ¿Cambiar de puerta?`))
              onReconfigure();
          }}
        >
          Cambiar
        </button>
      </footer>

      {result && <ResultOverlay r={result} onClose={() => setResult(null)} />}
      {panel === 'search' && (
        <Search
          gate={gate}
          onClose={() => setPanel(null)}
          onPick={(id) => {
            setPanel(null);
            void guarded(() => gate.manual(id));
          }}
        />
      )}
      {panel === 'alerts' && (
        <Alerts
          onClose={() => {
            setPanel(null);
            void refresh();
          }}
        />
      )}
      <span className="who">{auth.name}</span>
    </main>
  );
}

function ResultOverlay({ r, onClose }: { r: GateResult; onClose: () => void }) {
  return (
    <button type="button" className={`result ${r.tone}`} onClick={onClose} aria-live="assertive">
      {r.sector && <SectorPlate name={r.sector} size="xl" />}
      <span className="result-title">{r.title}</span>
      {r.holder && <span className="result-holder">{r.holder}</span>}
      {r.sector && <span className="result-detail">{r.sector}</span>}
      {r.verifyDocument !== undefined && (
        <span className="doc-check">
          PEDIR DOCUMENTO
          {r.verifyDocument ? <strong>Termina en {r.verifyDocument}</strong> : null}
        </span>
      )}
      {r.detail && <span className="result-detail">{r.detail}</span>}
      {r.offline && <span className="tag">Sin conexión: se confirmará después</span>}
    </button>
  );
}

function Search({ gate, onClose, onPick }: { gate: Gate; onClose: () => void; onPick: (ticketId: string) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ ticket: LocalTicket; entered: boolean }[]>([]);
  useEffect(() => {
    gate.search(q).then(setHits);
  }, [q, gate]);

  return (
    <div className="sheet">
      <div className="sheet-head">
        <h2>Buscar entrada</h2>
        <button type="button" className="quiet" onClick={onClose}>
          Cerrar
        </button>
      </div>
      <p className="muted">Para QR dañados. Escriba el nombre o los últimos 3 dígitos del documento y verifique la identidad en persona.</p>
      {/* biome-ignore lint/a11y/noAutofocus: la hoja se abre solo para escribir; en el celular abre el teclado de inmediato */}
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre o últimos 3 dígitos" />
      <ul className="list">
        {hits.map(({ ticket, entered }) => (
          <li key={ticket.id}>
            <div>
              <strong>{ticket.holderName}</strong>
              <span className="muted"> · doc. …{ticket.documentLast3}</span>
            </div>
            {entered ? (
              <span className="pill bad">Ya ingresó</span>
            ) : (
              <button type="button" className="primary small" onClick={() => onPick(ticket.id)}>
                Dejar pasar
              </button>
            )}
          </li>
        ))}
        {q.trim().length >= 2 && hits.length === 0 && <li className="muted">Sin resultados en esta puerta</li>}
      </ul>
    </div>
  );
}

function Alerts({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<Alert[]>([]);
  useEffect(() => {
    db.alerts.toArray().then(setItems);
  }, []);
  return (
    <div className="sheet">
      <div className="sheet-head">
        <h2>Avisos para el supervisor</h2>
        <button type="button" className="quiet" onClick={onClose}>
          Cerrar
        </button>
      </div>
      <ul className="list">
        {items.map((a) => (
          <li key={a.scanId}>
            <div>
              <strong>{a.holder}</strong>
              <div className="muted">{a.message}</div>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="primary"
        onClick={async () => {
          await db.alerts.clear();
          setItems([]);
        }}
      >
        Enterado, limpiar avisos
      </button>
    </div>
  );
}
