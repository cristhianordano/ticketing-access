import { type ReactNode, useEffect, useRef } from 'react';

/** Ventana modal nativa: maneja foco, Esc y lectores de pantalla sin código extra. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label={title}>
      <header className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="ghost" onClick={onClose} aria-label="Cerrar">
          ✕
        </button>
      </header>
      {children}
    </dialog>
  );
}
