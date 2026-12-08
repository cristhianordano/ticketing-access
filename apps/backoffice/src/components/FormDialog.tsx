import { type ReactNode, useState } from 'react';
import { errText } from '../lib/api';
import { Dialog } from './Dialog';

/**
 * Formulario en una ventana. El error se ve junto a los botones (siempre a la vista), no se puede enviar dos veces
 * y "Borrar" pide confirmación en el mismo lugar.
 */
export function FormDialog({
  title,
  submit,
  blocked,
  onSubmit,
  onClose,
  remove,
  children,
}: {
  title: string;
  submit: string;
  /** Por qué todavía no se puede guardar. */
  blocked?: string | false;
  onSubmit: () => Promise<unknown>;
  onClose: () => void;
  remove?: { label: string; run: () => Promise<unknown> };
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose} locked={busy}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(onSubmit);
        }}
      >
        {children}
        <div className="dialog-foot">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {!error && blocked && <p className="muted">{blocked}</p>}
          {asking && remove ? (
            <div className="row">
              <p className="grow">¿{remove.label}? No se puede deshacer.</p>
              <button type="button" className="danger" disabled={busy} onClick={() => void run(remove.run)}>
                {busy ? 'Borrando…' : 'Sí, borrar'}
              </button>
              <button type="button" disabled={busy} onClick={() => setAsking(false)}>
                No
              </button>
            </div>
          ) : (
            <div className="row">
              <button type="submit" className="primary" disabled={busy || !!blocked}>
                {busy ? 'Guardando…' : submit}
              </button>
              <button type="button" disabled={busy} onClick={onClose}>
                Cancelar
              </button>
              {remove && (
                <button
                  type="button"
                  className="link remove"
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    setAsking(true);
                  }}
                >
                  Borrar
                </button>
              )}
            </div>
          )}
        </div>
      </form>
    </Dialog>
  );
}
