import { uuidv7 } from 'uuidv7';
import type { Tx } from '../../db/client';
import { auditLog } from '../../db/schema';

export interface AuditEntry {
  organizerId: string;
  actorId?: string;
  action: string;
  entity: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

/** Se llama dentro de la misma transacción que el cambio: o quedan los dos, o ninguno. */
export async function record(tx: Tx, e: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    id: uuidv7(),
    organizerId: e.organizerId,
    actorId: e.actorId,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId,
    before: e.before,
    after: e.after,
  });
}
