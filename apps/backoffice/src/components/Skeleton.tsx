/** Mientras carga, se dibuja la forma de la pantalla (título y filas) en vez de un texto suelto. */
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="skeleton" role="status" aria-label="Cargando">
      <span className="skeleton-bar skeleton-title" />
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: filas decorativas sin identidad
        <span key={i} className="skeleton-bar" style={{ width: `${88 - i * 9}%` }} />
      ))}
    </div>
  );
}
