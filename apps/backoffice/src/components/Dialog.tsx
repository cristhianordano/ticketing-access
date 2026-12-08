import { type ReactNode, useEffect, useRef, useState } from 'react';

/** Ventana modal nativa: maneja foco, Esc y lectores de pantalla sin código extra. */
export function Dialog({
  title,
  onClose,
  locked,
  children,
}: {
  title: string;
  onClose: () => void;
  /** Hay algo guardándose: no se puede cerrar, o el resultado se perdería. */
  locked?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Quién abrió la ventana: al cerrarla el foco vuelve ahí.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    (
      dialog.querySelector<HTMLElement>('[data-autofocus]') ??
      dialog.querySelector<HTMLElement>('form input:not([readonly], [type="checkbox"]), form select')
    )?.focus();
    return () => queueMicrotask(() => !dialog.isConnected && opener?.focus());
  }, [opener]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={(e) => (locked ? e.preventDefault() : onClose())} aria-label={title}>
      <header className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="ghost dialog-close" onClick={onClose} disabled={locked} aria-label="Cerrar">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M4 4l10 10M14 4L4 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      {children}
    </dialog>
  );
}
