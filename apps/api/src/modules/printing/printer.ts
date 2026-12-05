import { connect } from 'node:net';

export interface PrinterTarget {
  host: string;
  port: number;
  timeoutMs?: number;
}

/** Envía bytes crudos a la impresora por TCP (puerto 9100 por defecto). Resuelve cuando la impresora acepta todo el trabajo. */
export function sendRaw(target: PrinterTarget, payload: string): Promise<void> {
  const timeoutMs = target.timeoutMs ?? 5000;
  return new Promise((resolve, reject) => {
    const socket = connect({ host: target.host, port: target.port });
    const fail = (err: Error) => {
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs, () => fail(new Error('La impresora no respondió a tiempo')));
    socket.once('error', (err) => fail(new Error(`No se pudo conectar con la impresora: ${err.message}`)));
    socket.once('connect', () => {
      socket.write(payload, 'utf8', (err) => {
        if (err) return fail(new Error(`No se pudo enviar a la impresora: ${err.message}`));
        // Cerrar después de escribir: la impresora imprime al recibir el trabajo completo.
        socket.end(() => resolve());
      });
    });
  });
}
