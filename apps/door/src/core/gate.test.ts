import 'fake-indexeddb/auto';
import { generateKeyPair, signTicket, type TicketClaims } from '@acceso/ticket-crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type Api,
  ApiError,
  type BatchResult,
  NetworkError,
  type ScanBody,
  type ServerResult,
  type Snapshot,
  type SyncPayload,
} from './api';
import { GateDB } from './db';
import { Gate } from './gate';

const uid = () => crypto.randomUUID();
const EVENT = uid();
const SESSION = uid();
const GATE1 = uid();
const GATE2 = uid();
const GENERAL = uid();
const VIP = uid();
const toB64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

/** Servidor simulado: se puede "cortar la red" y programar sus respuestas. */
class FakeApi implements Api {
  down = false;
  scanCalls: ScanBody[] = [];
  uploads: ScanBody[][] = [];
  scanResult: (b: ScanBody) => ServerResult = () => ({ result: 'accepted', holder: 'Ana Gómez', sector: 'General' });
  batchResult: (b: ScanBody) => BatchResult = (b) => ({ scanId: b.scanId, result: 'accepted', holder: 'Ana Gómez', sector: 'General' });
  next: SyncPayload = { cursor: 'c2', tickets: [], entered: [] };
  private guard() {
    if (this.down) throw new NetworkError('sin red');
  }
  async scan(b: ScanBody) {
    this.guard();
    this.scanCalls.push(b);
    return this.scanResult(b);
  }
  async manual() {
    this.guard();
    return this.scanResult({} as ScanBody);
  }
  mismatches: string[] = [];
  async mismatch(scanId: string) {
    this.guard();
    this.mismatches.push(scanId);
  }
  async syncScans(scans: ScanBody[]) {
    this.guard();
    this.uploads.push(scans);
    return scans.map(this.batchResult);
  }
  async changes() {
    this.guard();
    return this.next;
  }
  async snapshot(): Promise<Snapshot> {
    throw new Error('no se usa');
  }
}

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let db: GateDB;
let api: FakeApi;
let gate: Gate;

const claims = (over: Partial<TicketClaims> = {}): TicketClaims => ({
  ticketId: uid(),
  eventId: EVENT,
  sectorId: GENERAL,
  sessionMask: 1,
  revision: 0,
  keyId: 1,
  ...over,
});
const qr = (c: TicketClaims, key = keys.secretKey) => signTicket(c, key);
const local = (c: TicketClaims, over = {}) => ({
  id: c.ticketId,
  revision: c.revision,
  status: 'issued',
  sectorId: c.sectorId,
  sessionMask: c.sessionMask,
  holderName: 'Ana Gómez',
  documentLast3: '567',
  ...over,
});

async function setup(tickets: ReturnType<typeof local>[] = [], entered: string[] = []) {
  db = new GateDB(`test-${uid()}`);
  api = new FakeApi();
  // Avanza un milisegundo por lectura: el orden de subida depende de la hora.
  let tick = Date.parse('2026-10-25T21:04:00Z');
  gate = new Gate(db, api, () => new Date(tick++));
  await gate.install(
    {
      cursor: 'c1',
      tickets,
      entered,
      session: { id: SESSION, idx: 0, eventName: 'Final' },
      checkpoint: { id: GATE1, name: 'Puerta 1', sectorIds: [GENERAL] },
      publicKeys: [{ keyId: 1, publicKey: toB64(keys.publicKey) }],
      requireDocumentSectorIds: [],
    },
    { [GATE1]: 'Puerta 1', [GATE2]: 'Puerta 2' },
  );
}

beforeEach(async () => {
  keys = await generateKeyPair();
});

describe('sin conexión', () => {
  it('con un sector de otra puerta dice cuál es y adónde ir', async () => {
    const vip = claims({ sectorId: 'a0000000-0000-4000-8000-000000000009' });
    await setup();
    const cfg = gate.config;
    if (cfg) Object.assign(cfg, { sectorNames: { [vip.sectorId]: 'VIP' }, sectorGates: { [vip.sectorId]: ['Puerta 2'] } });
    api.down = true;
    expect(await gate.scan(await qr(vip))).toMatchObject({ code: 'wrong_sector', detail: 'Entrada VIP\nVaya a Puerta 2' });
  });

  it('al volver la red no deja pasar otra vez una entrada aceptada sin conexión y aún sin subir', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    await gate.scan(await qr(c));
    api.down = false;
    const r = await gate.scan(await qr(c));
    expect(r).toMatchObject({ code: 'already_used', offline: false });
    expect(api.scanCalls).toHaveLength(0);
    await gate.sync();
    expect(api.uploads[0]?.map((u) => u.deviceReason)).toEqual(['accepted', 'already_used']);
  });

  it('acepta una entrada válida con los datos del celular y la deja en cola', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    const r = await gate.scan(await qr(c));
    expect(r).toMatchObject({ tone: 'ok', title: 'PASE', holder: 'Ana Gómez', offline: true });
    expect(await gate.stats()).toMatchObject({ pending: 1, enteredHere: 1 });
  });

  it('la misma entrada dos veces: la segunda se rechaza con hora y puerta', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    const code = await qr(c);
    await gate.scan(code);
    const again = await gate.scan(code);
    expect(again).toMatchObject({ tone: 'bad', code: 'already_used', title: 'YA INGRESÓ', holder: 'Ana Gómez' });
    expect(again.detail).toMatch(/Puerta 1/);
  });

  it('cinco escaneos simultáneos del mismo QR: entra exactamente uno', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    const code = await qr(c);
    const results = await Promise.all(Array.from({ length: 5 }, () => gate.scan(code)));
    expect(results.filter((r) => r.tone === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r.code === 'already_used')).toHaveLength(4);
  });

  it('rechaza sector ajeno, otra fecha, anulada y reemplazada', async () => {
    const vip = claims({ sectorId: VIP });
    const otherDay = claims({ sessionMask: 0b10 });
    const voided = claims();
    const replaced = claims({ revision: 0 });
    await setup([local(vip), local(otherDay), local(voided, { status: 'void' }), local(replaced, { revision: 2 })]);
    api.down = true;
    expect(await gate.scan(await qr(vip))).toMatchObject({ tone: 'warn', code: 'wrong_sector' });
    expect(await gate.scan(await qr(otherDay))).toMatchObject({ tone: 'warn', code: 'wrong_session' });
    expect(await gate.scan(await qr(voided))).toMatchObject({ tone: 'bad', code: 'void' });
    expect(await gate.scan(await qr(replaced))).toMatchObject({ tone: 'bad', code: 'replaced', detail: 'Pida la entrada nueva' });
  });

  it('un QR de revisión más nueva que la copia local es válido (la copia está atrasada)', async () => {
    const c = claims({ revision: 3 });
    await setup([local(c, { revision: 2 })]);
    api.down = true;
    expect((await gate.scan(await qr(c))).tone).toBe('ok');
  });

  it('una entrada auténtica que no está en la copia local pasa, marcada como sin verificar', async () => {
    const c = claims();
    await setup([]);
    api.down = true;
    expect(await gate.scan(await qr(c))).toMatchObject({ tone: 'warn', unverified: true });
  });

  it('un QR con firma falsa se rechaza sin preguntar al servidor, pero queda registrado', async () => {
    await setup([]);
    const fake = await generateKeyPair();
    const r = await gate.scan(await qr(claims(), fake.secretKey));
    expect(r).toMatchObject({ tone: 'bad', code: 'invalid_qr' });
    expect(await gate.scan('hola')).toMatchObject({ code: 'invalid_qr' });
    expect(api.scanCalls).toHaveLength(0);
    expect((await gate.stats()).pending).toBe(2);
  });

  it('recarga la página sin internet y sigue validando', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    const reborn = new Gate(db, api);
    expect(await reborn.restore()).toBe(true);
    expect((await reborn.scan(await qr(c))).tone).toBe('ok');
    expect(await new Gate(new GateDB(`vacia-${uid()}`), api).restore()).toBe(false);
  });
});

describe('comprobar documento', () => {
  const withPolicy = async (c: TicketClaims, t: ReturnType<typeof local>[]) => {
    await setup(t);
    await gate.install(
      {
        cursor: 'c1',
        tickets: t,
        entered: [],
        session: { id: SESSION, idx: 0, eventName: 'Final' },
        checkpoint: { id: GATE1, name: 'Puerta 1', sectorIds: [GENERAL] },
        publicKeys: [{ keyId: 1, publicKey: toB64(keys.publicKey) }],
        requireDocumentSectorIds: [c.sectorId],
      },
      {},
    );
  };

  it('sin conexión muestra los últimos 3 dígitos cuando el sector lo exige', async () => {
    const c = claims();
    await withPolicy(c, [local(c, { documentLast3: '321' })]);
    api.down = true;
    expect(await gate.scan(await qr(c))).toMatchObject({ tone: 'warn', verifyDocument: '321' });
  });

  it('una entrada desconocida en un sector que exige documento lo pide sin dígitos', async () => {
    const c = claims();
    await withPolicy(c, []);
    api.down = true;
    expect(await gate.scan(await qr(c))).toMatchObject({ tone: 'warn', unverified: true, verifyDocument: '' });
  });

  it('con conexión usa lo que dice el servidor; sin exigencia no aparece nada', async () => {
    const c = claims();
    await setup([local(c)]);
    api.scanResult = () => ({ result: 'accepted', holder: 'Ana Gómez', sector: 'General', verifyDocument: '567' });
    expect(await gate.scan(await qr(c))).toMatchObject({ verifyDocument: '567', offline: false });
    api.scanResult = () => ({ result: 'accepted', holder: 'Luis', sector: 'General' });
    expect((await gate.scan(await qr(claims()))).verifyDocument).toBeUndefined();
  });
});

describe('con conexión', () => {
  it('confirma con el servidor y recuerda el ingreso por si luego se cae la red', async () => {
    const c = claims();
    await setup([local(c)]);
    const code = await qr(c);
    expect(await gate.scan(code)).toMatchObject({ tone: 'ok', offline: false, sector: 'General' });
    expect(api.scanCalls).toHaveLength(1);
    expect((await gate.stats()).pending).toBe(0); // el servidor ya lo sabe: no hace falta subirlo

    api.down = true;
    expect(await gate.scan(code)).toMatchObject({ code: 'already_used' });
  });

  it('muestra el motivo del servidor con hora y puerta del primer ingreso', async () => {
    const c = claims();
    await setup([local(c)]);
    api.scanResult = () => ({
      result: 'rejected',
      reason: 'already_used',
      holder: 'Ana Gómez',
      first: { at: '2026-10-25T20:30:00Z', checkpointId: GATE2 },
    });
    const r = await gate.scan(await qr(c));
    expect(r).toMatchObject({ tone: 'bad', title: 'YA INGRESÓ', offline: false });
    expect(r.detail).toMatch(/Puerta 2/);
    // y la próxima vez, sin red, también se sabe
    api.down = true;
    expect((await gate.scan(await qr(c))).code).toBe('already_used');
  });

  it('un rechazo del servidor distinto de la red no se "arregla" con los datos locales', async () => {
    const c = claims();
    await setup([local(c)]);
    api.scan = async () => {
      throw new ApiError('INVALID_REQUEST', 'Punto de control inexistente');
    };
    await expect(gate.scan(await qr(c))).rejects.toBeInstanceOf(ApiError);
    expect((await gate.stats()).pending).toBe(0);
  });
});

describe('sincronización', () => {
  it('sube lo pendiente, avisa de conflictos y baja los cambios', async () => {
    const a = claims();
    const b = claims();
    await setup([local(a), local(b)]);
    api.down = true;
    await gate.scan(await qr(a));
    await gate.scan(await qr(b));
    api.down = false;

    api.batchResult = (s) =>
      s.qr.length && s.scanId === api.uploads.at(-1)?.[0]?.scanId
        ? { scanId: s.scanId, result: 'accepted', holder: 'Ana Gómez', sector: 'General' }
        : { scanId: s.scanId, result: 'conflict', holder: 'Luis Pérez', first: { at: '2026-10-25T20:30:00Z', checkpointId: GATE2 } };
    api.next = { cursor: 'c2', tickets: [{ ...local(a), status: 'void' }], entered: [uid()] };

    const report = await gate.sync();
    expect(report).toMatchObject({ uploaded: 2, alerts: 1, applied: 2 });
    expect(api.uploads[0]?.every((s) => s.offline)).toBe(true);
    const stats = await gate.stats();
    expect(stats).toMatchObject({ pending: 0, alerts: 1 });
    expect((await db.alerts.toArray())[0]?.message).toMatch(/Entró dos veces.*Puerta 2/);
    expect(gate.config?.cursor).toBe('c2');
    expect((await db.tickets.get(a.ticketId))?.status).toBe('void');
  });

  it('informa al servidor qué decidió el celular: lo que dejó pasar y lo que rechazó', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    const code = await qr(c);
    await gate.scan(code); // deja pasar
    await gate.scan(code); // la reescanean: "ya ingresó", no pasa nadie
    await gate.scan('hola'); // QR falso
    api.down = false;
    await gate.sync();
    // El orden de subida depende de la hora de cada escaneo; lo que importa es qué decisión viaja con cada uno.
    const decisions = (api.uploads[0] ?? []).map((s) => `${s.decision}:${s.deviceReason}`).sort();
    expect(decisions).toEqual(['accepted:accepted', 'rejected:already_used', 'rejected:invalid_qr']);
  });

  it('si el servidor rechaza algo que se dejó pasar sin conexión, queda un aviso', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    await gate.scan(await qr(c));
    api.down = false;
    api.batchResult = (s) => ({ scanId: s.scanId, result: 'rejected', reason: 'void', holder: 'Ana Gómez' });
    expect((await gate.sync()).alerts).toBe(1);
    expect((await db.alerts.toArray())[0]?.message).toMatch(/no valía: anulada/);
  });

  it('si se corta la red a mitad, nada se pierde y se reintenta', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    await gate.scan(await qr(c));
    await expect(gate.sync()).rejects.toBeInstanceOf(NetworkError);
    expect((await gate.stats()).pending).toBe(1);
    api.down = false;
    expect((await gate.sync()).uploaded).toBe(1);
    expect((await gate.stats()).pending).toBe(0);
    expect((await gate.sync()).uploaded).toBe(0); // y no se vuelve a subir
  });

  it('descargar de nuevo la configuración no borra los ingresos pendientes', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    const code = await qr(c);
    await gate.scan(code);
    await gate.install(
      {
        cursor: 'c9',
        tickets: [local(c)],
        entered: [],
        session: { id: SESSION, idx: 0, eventName: 'Final' },
        checkpoint: { id: GATE1, name: 'Puerta 1', sectorIds: [GENERAL] },
        publicKeys: [{ keyId: 1, publicKey: toB64(keys.publicKey) }],
        requireDocumentSectorIds: [],
      },
      { [GATE1]: 'Puerta 1' },
    );
    expect((await gate.scan(code)).code).toBe('already_used');
    expect((await gate.stats()).pending).toBe(2);
  });

  it('no se solapa consigo misma', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    await gate.scan(await qr(c));
    api.down = false;
    const [a, b] = await Promise.all([gate.sync(), gate.sync()]);
    expect(a.uploaded + b.uploaded).toBe(1);
    expect(api.uploads).toHaveLength(1);
  });
});

describe('cifrado local', () => {
  it('nombre y documento no quedan legibles en la base, pero la búsqueda y el escaneo los usan', async () => {
    const a = claims();
    await setup([local(a, { holderName: 'José Peña', documentLast3: '321', document: '1234321' })]);
    const row = await db.tickets.get(a.ticketId);
    expect(JSON.stringify([row?.holderName, row?.document, row?.documentLast3])).toBe('[null,null,null]');
    expect(row?.pii).toBeInstanceOf(Uint8Array);
    expect((await gate.search('jose'))[0]?.ticket.document).toBe('1234321');
    api.down = true; // sin conexión decide la copia local, que hay que descifrar
    expect((await gate.scan(await qr(a))).holder).toBe('José Peña');
  });
});

describe('búsqueda manual', () => {
  it('encuentra mientras se escribe por nombre sin tildes o por el comienzo del documento, y marca quién ya entró', async () => {
    const a = claims();
    const b = claims();
    const c = claims();
    await setup(
      [
        local(a, { holderName: 'José Peña', documentLast3: '321', document: '1234321' }),
        local(b, { holderName: 'María Núñez', documentLast3: '999', document: '4321999' }),
        local(c, { holderName: 'Otro', documentLast3: '999', document: '5555999' }),
      ],
      [a.ticketId],
    );
    expect((await gate.search('jose pena'))[0]).toMatchObject({ entered: true, ticket: { id: a.ticketId } });
    expect(await gate.search('4.321.999')).toMatchObject([{ entered: false, ticket: { id: b.ticketId } }]);
    expect(await gate.search('43')).toMatchObject([{ ticket: { id: b.ticketId } }]); // autocompleta desde el comienzo
    expect(await gate.search('999')).toEqual([]); // los últimos dígitos ya no: coinciden entre personas
    expect(await gate.search('x')).toEqual([]);
    await db.tickets.update(b.ticketId, { status: 'void' });
    gate = new Gate(db, api); // la copia descifrada vive en memoria: otra puerta la lee de nuevo
    await gate.restore();
    expect(await gate.search('4.321.999')).toMatchObject([{ ticket: { id: b.ticketId, status: 'void' } }]);
  });

  it('el ingreso manual lo decide el servidor', async () => {
    const c = claims();
    await setup([local(c)]);
    expect(await gate.manual(c.ticketId)).toMatchObject({ tone: 'ok', offline: false });
    api.down = true;
    await expect(gate.manual(c.ticketId)).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('el documento no coincide', () => {
  it('sin conexión: libera la entrada y se sube en el orden en que pasó', async () => {
    const c = claims();
    await setup([local(c)]);
    api.down = true;
    const code = await qr(c);
    const first = await gate.scan(code);
    expect(await gate.mismatch(first)).toMatchObject({ tone: 'bad', title: 'NO PASA', holder: 'Ana Gómez' });
    expect(await gate.stats()).toMatchObject({ enteredHere: 0 });
    expect(await gate.scan(code)).toMatchObject({ code: 'accepted' });

    const order: string[] = [];
    api.down = false;
    api.mismatch = async (scanId) => void order.push(`deshacer ${scanId}`);
    api.syncScans = async (scans) => {
      order.push(...scans.map((s) => `subir ${s.scanId}`));
      return scans.map(api.batchResult);
    };
    await gate.sync();
    expect(order.slice(0, 2)).toEqual([`subir ${first.scanId}`, `deshacer ${first.scanId}`]);
    expect(await gate.stats()).toMatchObject({ pending: 0 });
  });

  it('si el servidor no lo acepta, avisa para el supervisor', async () => {
    const c = claims();
    await setup([local(c)]);
    await gate.mismatch(await gate.scan(await qr(c)));
    api.mismatch = async () => {
      throw new ApiError('FORBIDDEN', 'no');
    };
    expect(await gate.sync()).toMatchObject({ alerts: 1 });
    expect(await gate.stats()).toMatchObject({ pending: 0, alerts: 1 });
  });
});
