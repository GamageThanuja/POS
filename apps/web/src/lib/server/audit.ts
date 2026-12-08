import "server-only";
import type { Transaction } from "@pos/db";
import { schema as s } from "@pos/db";

/**
 * Audit log writer (FR-RPT-02, -03). Called inside the same transaction as the
 * change so the record and the action commit together. The table is
 * append-only for every role. Never pass PINs, tokens or hashes.
 */
export interface AuditActor {
  tenantId: string;
  outletId: string | null;
  userId: string | null;
  deviceId: string | null;
  requestId: string | null;
}

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  approverId?: string | null;
  before?: unknown;
  after?: unknown;
}

const plain = (v: unknown) =>
  v === undefined || v === null
    ? null
    : (JSON.parse(
        JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)),
      ) as unknown);

export async function writeAudit(
  tx: Transaction,
  actor: AuditActor,
  entry: AuditEntry,
): Promise<void> {
  await tx.insert(s.auditLog).values({
    tenantId: actor.tenantId,
    outletId: actor.outletId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    approverId: entry.approverId ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    before: plain(entry.before),
    after: plain(entry.after),
    requestId: actor.requestId,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  });
}
