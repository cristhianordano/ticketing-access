import { type ReactNode, useState } from 'react';
import { Dialog } from './Dialog';

export interface ConfirmSpec {
  title: string;
  /** Qué va a pasar, con las cifras concretas, y si se puede deshacer. */
  body: ReactNode;
  /** El verbo de la acción: "Cerrar turno", no "Aceptar". */
  label: string;
  danger?: boolean;
  /** Si lanza un error, el diálogo sigue abierto y lo muestra: el operario no cree que algo ocurrió cuando no ocurrió. */
  onConfirm: () => unknown;
}

/** Confirmación antes de lo irreversible. En acciones peligrosas el foco empieza en "Cancelar". */
export function Confirm({ spec, onClose }: { spec: ConfirmSpec; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Dialog title={spec.title} onClose={onClose} locked={busy}>
      <div className="stack">
        {spec.body}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className={spec.danger ? 'danger' : 'primary'}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await spec.onConfirm();
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Algo falló. Intente de nuevo; si se repite, avise al administrador.');
                setBusy(false);
              }
            }}
          >
            {busy ? 'Procesando…' : spec.label}
          </button>
          {/* En una acción irreversible, el foco inicial va a la salida segura. */}
          <button type="button" disabled={busy} onClick={onClose} data-autofocus={spec.danger || undefined}>
            Cancelar
          </button>
        </div>
      </div>
    </Dialog>
  );
}
