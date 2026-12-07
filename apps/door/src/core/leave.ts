/** Cerrar sesión sin internet deja la puerta inutilizable: se bloquea; con conexión, se confirma. */
export function confirmLeave(): boolean {
  if (!navigator.onLine) {
    alert('Sin internet. No cierre sesión: no podría volver a entrar.');
    return false;
  }
  return confirm('¿Cerrar sesión? Necesitará internet para volver a entrar.');
}
