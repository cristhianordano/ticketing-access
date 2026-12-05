import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { sendRaw } from './printer';

// Impresora simulada: un servidor TCP que guarda todo lo que recibe, como el puerto raw de la PM45.
function fakePrinter(): Promise<{ server: Server; port: number; received: () => string }> {
  return new Promise((resolve) => {
    let data = '';
    const server = createServer((socket) => {
      socket.on('data', (c) => (data += c.toString('utf8')));
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      resolve({ server, port, received: () => data });
    });
  });
}

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

describe('envío a la impresora', () => {
  it('entrega el trabajo completo en un solo envío', async () => {
    const p = await fakePrinter();
    servers.push(p.server);
    const job = '^XA^FDHola^FS^XZ\n'.repeat(3);
    await sendRaw({ host: '127.0.0.1', port: p.port }, job);
    await new Promise((r) => setTimeout(r, 50));
    expect(p.received()).toBe(job);
  });

  it('informa en español cuando la impresora no está encendida o no responde', async () => {
    const p = await fakePrinter();
    servers.push(p.server);
    const closedPort = p.port;
    await new Promise((r) => p.server.close(r));
    servers.length = 0;
    await expect(sendRaw({ host: '127.0.0.1', port: closedPort, timeoutMs: 1000 }, '^XA^XZ')).rejects.toThrow(
      /No se pudo conectar con la impresora/,
    );
  });
});
