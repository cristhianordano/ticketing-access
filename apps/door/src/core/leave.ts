import { serverReachable } from './lock';

/**
 * Cerrar sesión sin llegar al servidor deja la puerta inutilizable: se bloquea; con servidor, se confirma.
 * No alcanza con `navigator.onLine`: en una red saturada dice que hay internet.
 */
export async function confirmLeave(): Promise<boolean> {
  if (!(await serverReachable())) {
    alert('Sin conexión con el sistema. No cierre sesión: no podría volver a entrar.');
    return false;
  }
  return confirm(
    '¿Cerrar sesión? Se borran las entradas descargadas y necesitará internet para volver a entrar. Lo escaneado sin subir se conserva.',
  );
}
