import { normalizeDocument } from '@acceso/contracts';
import { setSectorColors } from '@acceso/design/SectorPlate';
import { type TicketClaims, validForSession, verifyTicket } from '@acceso/ticket-crypto';
import { type Api, ApiError, NetworkError, type ServerResult, type Snapshot, type SyncPayload } from './api';
import type { Alert, GateConfig, GateDB, LocalTicket, OutboxItem } from './db';
import { openAlert, openTicket, sealAlert, sealTicket } from './vault';

export type Tone = 'ok' | 'bad' | 'warn';

/** Título del resultado que pide revisar el documento: lo usan la puerta y el almacén local. */
export const REVIEW_TITLE = 'REVISE DOCUMENTO';

/** Lo que se le muestra al operario. Todo lo necesario para decidir en un vistazo. */
export interface GateResult {
  tone: Tone;
  code: string;
  title: string;
  detail?: string;
  holder?: string;
  sector?: string;
  /** Hay que comprobar el documento del asistente: últimos 3 dígitos ('' si no se conocen). */
  verifyDocument?: string;
  /** Se decidió con los datos del celular, sin confirmar con el servidor. */
  offline: boolean;
  /** Firma auténtica pero la entrada no está en la copia local (vendida después de la última sincronización). */
  unverified?: boolean;
  /** Presentes en un ingreso aceptado: permiten deshacerlo si el documento no coincide. */
  scanId?: string;
  ticketId?: string;
}

export interface SyncReport {
  uploaded: number;
  alerts: number;
  applied: number;
}

const time = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : undefined;
/** Motivos del servidor en palabras del operario: [título, detalle, tono]. */
const REJECTIONS: Record<string, [string, string | undefined, Tone]> = {
  invalid_qr: ['NO VÁLIDA', 'QR falso\nNo la deje pasar', 'bad'],
  unknown_ticket: ['NO EXISTE', 'No la deje pasar\nLlame al supervisor', 'bad'],
  not_sold: ['NO VENDIDA', 'Impresa, sin vender', 'bad'],
  void: ['ANULADA', 'No la deje pasar\nLlame al supervisor', 'bad'],
  replaced: ['QR REEMPLAZADO', 'Pida la entrada nueva', 'bad'],
  wrong_session: ['OTRA FECHA', 'Revise la fecha de la entrada', 'warn'],
  wrong_sector: ['OTRA PUERTA', 'Su sector no entra por aquí', 'warn'],
};

/** Ingreso aceptado. Si hay que mirar el documento, la pantalla es de advertencia y no se va sola. */
function accepted(r: Omit<GateResult, 'tone' | 'code' | 'title'>): GateResult {
  const check = r.verifyDocument !== undefined || r.unverified;
  return { ...r, tone: check ? 'warn' : 'ok', code: 'accepted', title: check ? REVIEW_TITLE : 'PASE' };
}

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export class Gate {
  private cfg?: GateConfig;
  private keys = new Map<number, Uint8Array>();
  private syncing = false;

  constructor(
    private db: GateDB,
    private api: Api,
    private now: () => Date = () => new Date(),
  ) {}

  get config(): GateConfig | undefined {
    return this.cfg;
  }

  /** Recupera la configuración guardada (por ejemplo, tras recargar la página sin internet). */
  async restore(): Promise<boolean> {
    const cfg = await this.db.getMeta<GateConfig>('config');
    if (!cfg) return false;
    this.use(cfg);
    return true;
  }

  /**
   * Reemplaza los datos locales con la descarga inicial. Los escaneos pendientes de subir NO se pierden:
   * sus entradas siguen marcadas como ingresadas.
   */
  async install(snap: Snapshot, checkpointNames: Record<string, string> = {}): Promise<void> {
    const cfg: GateConfig = {
      eventName: snap.session.eventName,
      checkpointId: snap.checkpoint.id,
      checkpointName: snap.checkpoint.name,
      sessionId: snap.session.id,
      sessionIdx: snap.session.idx,
      sectorIds: snap.checkpoint.sectorIds,
      requireDocumentSectorIds: snap.requireDocumentSectorIds,
      cursor: snap.cursor,
      keys: snap.publicKeys,
      checkpointNames,
      sectorNames: snap.sectorNames,
      sectorColors: snap.sectorColors,
      sectorGates: snap.sectorGates,
    };
    const pending = await this.pendingEntries();
    const sealed = await this.sealAll(snap.tickets);
    await this.db.transaction('rw', this.db.tickets, this.db.entered, this.db.meta, async () => {
      await this.db.tickets.clear();
      await this.db.entered.clear();
      await this.db.tickets.bulkPut(sealed);
      await this.db.entered.bulkPut(snap.entered.map((ticketId) => ({ ticketId })));
      await this.db.entered.bulkPut(
        pending.map((p) => ({ ticketId: p.ticketId as string, at: p.occurredAt, checkpointId: p.checkpointId })),
      );
      await this.db.setMeta('config', cfg);
    });
    this.use(cfg);
  }

  private use(cfg: GateConfig) {
    this.cfg = cfg;
    setSectorColors(cfg.sectorColors ?? {});
    this.keys = new Map(cfg.keys.map((k) => [k.keyId, new Uint8Array(fromBase64(k.publicKey))]));
    this.warm();
  }

  /** Descifrar 50.000 entradas tarda segundos en un celular: se hace de antemano, no en la primera búsqueda. */
  private warm() {
    this.opened = undefined;
    void this.readable().catch(() => {});
  }

  private get c(): GateConfig {
    if (!this.cfg) throw new Error('La puerta no está configurada');
    return this.cfg;
  }

  // ---------- escaneo ----------

  /** Primero pregunta al servidor (máx. 800 ms); si no responde, decide con los datos del celular. */
  async scan(qr: string): Promise<GateResult> {
    const c = this.c;
    const scanId = crypto.randomUUID();
    const occurredAt = this.now().toISOString();
    const verified = await verifyTicket(qr, this.keys);

    if (!verified.ok) {
      // Sin firma válida no hace falta preguntar nada; igual se sube para que quede registrado el intento.
      await this.db.outbox.add({
        scanId,
        qr,
        sessionId: c.sessionId,
        checkpointId: c.checkpointId,
        occurredAt,
        status: 'pending',
        localResult: 'invalid_qr',
      });
      return this.rejected('invalid_qr', false);
    }

    // Entró por este celular sin conexión y todavía no se subió: el servidor no lo sabe y la dejaría pasar otra vez.
    if ((await this.pendingEntries()).some((p) => p.ticketId === verified.claims.ticketId)) {
      return { ...(await this.decideLocally(scanId, qr, verified.claims, occurredAt)), offline: false };
    }

    try {
      const r = await this.api.scan({ scanId, qr, sessionId: c.sessionId, checkpointId: c.checkpointId, occurredAt });
      await this.remember(verified.claims.ticketId, r, occurredAt);
      const result = this.fromServer(r, false);
      if (result.code === 'accepted') return { ...result, scanId, ticketId: verified.claims.ticketId };
      return result.code === 'wrong_sector' ? this.redirect(result, verified.claims.sectorId) : result;
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
    }
    return this.decideLocally(scanId, qr, verified.claims, occurredAt);
  }

  private async decideLocally(scanId: string, qr: string, claims: TicketClaims, occurredAt: string): Promise<GateResult> {
    const c = this.c;
    const stored = await this.db.tickets.get(claims.ticketId);
    const local = stored && (await openTicket(this.db, stored));
    // Todo dentro de una transacción: dos escaneos casi simultáneos del mismo QR no pueden ganar los dos.
    return this.db.transaction('rw', this.db.entered, this.db.outbox, async () => {
      const queue = (localResult: string) =>
        this.db.outbox.add({
          scanId,
          ticketId: claims.ticketId,
          qr,
          sessionId: c.sessionId,
          checkpointId: c.checkpointId,
          occurredAt,
          status: 'pending',
          localResult,
        });

      if (!c.sectorIds.includes(claims.sectorId)) {
        await queue('wrong_sector');
        return this.redirect(this.rejected('wrong_sector', true), claims.sectorId);
      }
      if (!validForSession(claims, c.sessionIdx)) {
        await queue('wrong_session');
        return this.rejected('wrong_session', true);
      }

      if (local?.status === 'void') {
        await queue('void');
        return this.rejected('void', true, local.holderName);
      }
      // Un QR de revisión anterior fue reemplazado. Uno de revisión posterior es válido: la copia local está desactualizada.
      if (local && claims.revision < local.revision) {
        await queue('replaced');
        return this.rejected('replaced', true, local.holderName);
      }

      const already = await this.db.entered.get(claims.ticketId);
      if (already) {
        await queue('already_used');
        return this.alreadyUsed(already.at, already.checkpointId, local?.holderName, true);
      }

      await this.db.entered.put({ ticketId: claims.ticketId, at: occurredAt, checkpointId: c.checkpointId });
      await queue('accepted');
      return accepted({
        scanId,
        ticketId: claims.ticketId,
        holder: local?.holderName ?? 'Venta reciente',
        sector: c.sectorNames?.[claims.sectorId],
        verifyDocument: c.requireDocumentSectorIds.includes(claims.sectorId) ? (local?.documentLast3 ?? '') : undefined,
        offline: true,
        unverified: !local,
      });
    });
  }

  /** Ingreso a mano (QR dañado). Solo con conexión: el servidor aplica todas las reglas. */
  async manual(ticketId: string): Promise<GateResult> {
    const c = this.c;
    const scanId = crypto.randomUUID();
    const r = await this.api.manual({ scanId, ticketId, sessionId: c.sessionId, checkpointId: c.checkpointId });
    await this.remember(ticketId, r, this.now().toISOString());
    const result = this.fromServer(r, false);
    return result.code === 'accepted' ? { ...result, scanId, ticketId } : result;
  }

  /**
   * El documento no coincide: la persona no pasa y la entrada vuelve a quedar sin usar. Se anota en el celular
   * (sirve igual sin conexión) y se sube en la próxima sincronización.
   */
  async mismatch(r: GateResult): Promise<GateResult> {
    const c = this.c;
    const { scanId, ticketId } = r;
    if (!scanId || !ticketId) throw new Error('Este ingreso no se puede deshacer');
    await this.db.transaction('rw', this.db.entered, this.db.outbox, async () => {
      await this.db.entered.delete(ticketId);
      await this.db.outbox.add({
        scanId: crypto.randomUUID(),
        revertsScanId: scanId,
        ticketId,
        qr: '',
        sessionId: c.sessionId,
        checkpointId: c.checkpointId,
        occurredAt: this.now().toISOString(),
        status: 'pending',
        localResult: 'document_mismatch',
      });
    });
    return this.bad('document_mismatch', 'NO PASA', 'Documento no coincide\nLlame al supervisor', r.offline, 'bad', r.holder);
  }

  /** Busca en la copia local mientras se escribe: por nombre (sin tildes) o por el comienzo del documento. */
  async search(q: string): Promise<{ ticket: LocalTicket; entered: boolean }[]> {
    const needle = plain(q.trim());
    if (needle.length < 2) return [];
    const doc = normalizeDocument(q).toLowerCase();
    // Las anuladas también salen: si se ocultan, parece que la persona no tiene entrada.
    const hits = (await this.readable())
      .filter((t) => plain(t.holderName).includes(needle) || !!t.document?.toLowerCase().startsWith(doc))
      .slice(0, 21); // uno de más: la pantalla muestra 20 y avisa si hay más
    const entered = new Set((await this.db.entered.bulkGet(hits.map((h) => h.id))).filter(Boolean).map((e) => e?.ticketId));
    return hits.map((ticket) => ({ ticket, entered: entered.has(ticket.id) }));
  }

  /** Copia descifrada, solo en memoria. Se rehace cuando cambian las entradas. */
  private opened?: Promise<LocalTicket[]>;
  private readable() {
    this.opened ??= this.db.tickets.toArray().then((all) => Promise.all(all.map((t) => openTicket(this.db, t))));
    return this.opened;
  }
  private sealAll(tickets: LocalTicket[]) {
    this.opened = undefined;
    return Promise.all(tickets.map((t) => sealTicket(this.db, t)));
  }

  async alertList(): Promise<Alert[]> {
    return Promise.all((await this.db.alerts.toArray()).map((a) => openAlert(this.db, a)));
  }

  // ---------- sincronización ----------

  /** Sube lo pendiente y baja los cambios. Seguro de llamar seguido: no se pisa a sí misma. */
  async sync(): Promise<SyncReport> {
    const report: SyncReport = { uploaded: 0, alerts: 0, applied: 0 };
    if (this.syncing) return report;
    this.syncing = true;
    try {
      for (;;) {
        const pending = (await this.db.outbox.where('status').equals('pending').toArray()).sort((a, b) =>
          a.occurredAt.localeCompare(b.occurredAt),
        );
        const first = pending[0];
        if (!first) break;
        // Se sube en el orden en que pasó: un "no coincide" va después de su ingreso y antes de un nuevo escaneo.
        if (first.revertsScanId) {
          report.alerts += await this.revert(first, first.revertsScanId);
          report.uploaded++;
          continue;
        }
        const next = pending.findIndex((p) => p.revertsScanId);
        const batch = pending.slice(0, next === -1 ? 100 : Math.min(next, 100));
        const results = await this.api.syncScans(
          batch.map((b) => ({
            scanId: b.scanId,
            qr: b.qr,
            sessionId: b.sessionId,
            checkpointId: b.checkpointId,
            occurredAt: b.occurredAt,
            offline: true,
            // Se informa lo que el celular decidió: un rechazo local no dejó pasar a nadie y el servidor solo lo registra.
            decision: b.localResult === 'accepted' ? ('accepted' as const) : ('rejected' as const),
            deviceReason: b.localResult,
          })),
        );
        const byId = new Map(results.map((r) => [r.scanId, r]));
        let settled = 0;
        for (const item of batch) {
          const r = byId.get(item.scanId);
          report.alerts += await this.settle(item, r);
          if (r) settled++;
        }
        report.uploaded += settled;
        if (settled === 0) break; // el servidor no devolvió ninguno: se reintenta en la próxima vuelta
      }
      await this.db.outbox.where('status').equals('sent').delete();
      report.applied = await this.pull();
      return report;
    } finally {
      this.syncing = false;
    }
  }

  /** Marca el escaneo como enviado y avisa si el servidor no coincide con lo que se le mostró al operario. */
  private async settle(item: OutboxItem, r: Awaited<ReturnType<Api['syncScans']>>[number] | undefined): Promise<number> {
    if (!r) return 0; // el servidor no lo devolvió: sigue pendiente y se reintenta
    await this.db.outbox.update(item.scanId, { status: 'sent' });
    const acceptedHere = item.localResult === 'accepted';
    let message: string | undefined;
    if ('error' in r) message = 'Un escaneo no se pudo registrar.';
    else if (r.result === 'conflict') message = `Entró dos veces. Primera: ${time(r.first.at)}, ${this.where(r.first.checkpointId)}.`;
    else if (r.result === 'rejected' && acceptedHere)
      message = `Pasó sin conexión, pero la entrada no valía: ${(REJECTIONS[r.reason]?.[0] ?? 'rechazada').toLowerCase()}.`;
    if (!message) return 0;
    const holder = 'holder' in r && r.holder ? r.holder : 'Entrada desconocida';
    await this.db.alerts.put(await sealAlert(this.db, { scanId: item.scanId, at: item.occurredAt, holder, message }));
    return 1;
  }

  private async revert(item: OutboxItem, scanId: string): Promise<number> {
    let alerts = 0;
    try {
      await this.api.mismatch(scanId, { id: item.scanId, sessionId: item.sessionId, occurredAt: item.occurredAt });
    } catch (e) {
      // Sin red o sesión vencida: queda pendiente. Si el servidor lo rechaza, reintentar no cambia nada: se avisa.
      if (!(e instanceof ApiError)) throw e;
      const stored = item.ticketId ? await this.db.tickets.get(item.ticketId) : undefined;
      const ticket = stored && (await openTicket(this.db, stored));
      await this.db.alerts.put(
        await sealAlert(this.db, {
          scanId: item.scanId,
          at: item.occurredAt,
          holder: ticket?.holderName ?? 'Entrada desconocida',
          message: 'Documento no coincide, pero la entrada quedó como usada.',
        }),
      );
      alerts = 1;
    }
    await this.db.outbox.update(item.scanId, { status: 'sent' });
    return alerts;
  }

  private async pull(): Promise<number> {
    const c = this.c;
    const p: SyncPayload = await this.api.changes({ checkpointId: c.checkpointId, sessionId: c.sessionId, since: c.cursor });
    const have = new Set((await this.db.entered.bulkGet(p.entered)).filter(Boolean).map((e) => e?.ticketId));
    const sealed = await this.sealAll(p.tickets);
    await this.db.transaction('rw', this.db.tickets, this.db.entered, this.db.meta, async () => {
      await this.db.tickets.bulkPut(sealed);
      await this.db.entered.bulkPut(p.entered.filter((id) => !have.has(id)).map((ticketId) => ({ ticketId })));
      this.cfg = { ...c, cursor: p.cursor };
      await this.db.setMeta('config', this.cfg);
    });
    if (p.tickets.length) this.warm();
    return p.tickets.length + p.entered.length;
  }

  async stats() {
    const c = this.c;
    return {
      pending: await this.db.outbox.where('status').equals('pending').count(),
      alerts: await this.db.alerts.filter((a) => !a.seen).count(),
      alertsTotal: await this.db.alerts.count(),
      enteredHere: await this.db.entered.filter((e) => e.checkpointId === c.checkpointId).count(),
    };
  }

  // ---------- internos ----------

  /** Ingresos aceptados en este celular que el servidor todavía no recibió (sin los deshechos por "no coincide"). */
  private async pendingEntries(): Promise<OutboxItem[]> {
    const pending = await this.db.outbox.where('status').equals('pending').toArray();
    return pending.filter((p) => p.ticketId && p.localResult === 'accepted' && !pending.some((m) => m.revertsScanId === p.scanId));
  }

  /** Lo que dijo el servidor se guarda para que, si luego se cae la red, el celular no deje pasar de nuevo. */
  private async remember(ticketId: string, r: ServerResult, occurredAt: string) {
    if (r.result === 'accepted') await this.db.entered.put({ ticketId, at: occurredAt, checkpointId: this.c.checkpointId });
    else if (r.result === 'rejected' && r.reason === 'already_used' && r.first)
      await this.db.entered.put({ ticketId, at: r.first.at, checkpointId: r.first.checkpointId });
  }

  private where(checkpointId?: string) {
    return (checkpointId && this.c.checkpointNames[checkpointId]) || 'otra puerta';
  }

  private bad(code: string, title: string, detail: string | undefined, offline: boolean, tone: Tone = 'bad', holder?: string): GateResult {
    return { tone, code, title, detail, holder, offline };
  }

  private alreadyUsed(at: string | undefined, checkpointId: string | undefined, holder: string | undefined, offline: boolean): GateResult {
    const when = time(at);
    return this.bad(
      'already_used',
      'YA INGRESÓ',
      `${when ? `${when} · ${this.where(checkpointId)}` : 'En otra puerta'}\nNo la deje pasar`,
      offline,
      'bad',
      holder,
    );
  }

  private fromServer(r: ServerResult, offline: boolean): GateResult {
    if (r.result === 'accepted') return accepted({ holder: r.holder, sector: r.sector, verifyDocument: r.verifyDocument, offline });
    if (r.result === 'conflict') return this.alreadyUsed(r.first.at, r.first.checkpointId, r.holder, offline);
    if (r.reason === 'already_used') return this.alreadyUsed(r.first?.at, r.first?.checkpointId, r.holder, offline);
    return this.rejected(r.reason, offline, r.holder);
  }

  /** Dice qué sector es la entrada y por qué puerta entra. Sin esos datos queda el mensaje genérico. */
  private redirect(result: GateResult, sectorId: string): GateResult {
    const name = this.c.sectorNames?.[sectorId];
    const gates = this.c.sectorGates?.[sectorId];
    if (!name || !gates?.length) return result;
    return { ...result, detail: `Entrada ${name}\nVaya a ${gates.join(' o ')}` };
  }

  private rejected(reason: string, offline: boolean, holder?: string): GateResult {
    const [title, detail, tone] = REJECTIONS[reason] ?? ['RECHAZADA', 'Llame al supervisor', 'bad'];
    return this.bad(reason, title, detail, offline, tone, holder);
  }
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}
