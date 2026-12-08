import { and, asc, eq, inArray, sql } from "drizzle-orm";
import * as s from "../schema";
import { audit, CliError, inTenant, type Actor, type CliContext } from "./context";

/**
 * Paired devices without a back office (docs/plans/M2.md decision 2; W21 is
 * Phase 2). Revoking a device ends its sessions (trigger) and sends it back to
 * the pairing screen.
 */

export interface DeviceRow {
  id: string;
  name: string;
  kind: string;
  status: string;
  binding: string | null;
  lastSeenAt: Date | null;
}

export async function listDevices(ctx: CliContext, includeRevoked = false): Promise<DeviceRow[]> {
  return inTenant(ctx, (tx) =>
    tx
      .select({
        id: s.devices.id,
        name: s.devices.name,
        kind: s.devices.kind,
        status: s.devices.status,
        binding: sql<string | null>`coalesce(${s.registers.name}, ${s.stations.name})`,
        lastSeenAt: s.devices.lastSeenAt,
      })
      .from(s.devices)
      .leftJoin(s.registers, eq(s.registers.id, s.devices.registerId))
      .leftJoin(s.stations, eq(s.stations.id, s.devices.stationId))
      .where(
        and(
          eq(s.devices.outletId, ctx.outletId),
          inArray(
            s.devices.status,
            includeRevoked ? ["pending", "active", "revoked"] : ["pending", "active"],
          ),
        ),
      )
      .orderBy(asc(s.devices.status), asc(s.devices.name)),
  );
}

/** Revokes one device, chosen by id or by a name that matches exactly one live device. */
export async function revokeDevice(
  ctx: CliContext,
  actor: Actor,
  target: { id?: string; name?: string },
): Promise<DeviceRow> {
  if (!target.id && !target.name)
    throw new CliError('Pass --id <device id> or --name "<device name>"');
  return inTenant(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(s.devices)
      .where(
        and(
          eq(s.devices.outletId, ctx.outletId),
          inArray(s.devices.status, ["pending", "active"]),
          target.id ? eq(s.devices.id, target.id) : eq(s.devices.name, target.name!),
        ),
      )
      .for("update");
    if (rows.length === 0) throw new CliError("No paired or pending device matches");
    if (rows.length > 1)
      throw new CliError(
        `${rows.length} devices are named "${target.name}". Use --id (see device:list)`,
      );
    const d = rows[0]!;
    await tx
      .update(s.devices)
      .set({
        status: "revoked",
        revokedAt: new Date(),
        tokenHash: null,
        updatedAt: new Date(),
        updatedBy: actor.id,
      })
      .where(eq(s.devices.id, d.id));
    await audit(
      tx,
      ctx,
      actor,
      "device.revoked",
      { type: "device", id: d.id },
      { name: d.name, kind: d.kind, status: d.status },
      { status: "revoked" },
    );
    return {
      id: d.id,
      name: d.name,
      kind: d.kind,
      status: "revoked",
      binding: null,
      lastSeenAt: d.lastSeenAt,
    };
  });
}
