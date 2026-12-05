/** Falló una carga: se dice qué pasó y se ofrece reintentar, en vez de dejar "Cargando…" para siempre. */
export function LoadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <section className="panel narrow stack">
      <p className="error" role="alert">
        {text}
      </p>
      <div className="row">
        <button type="button" onClick={onRetry}>
          Reintentar
        </button>
      </div>
    </section>
  );
}
