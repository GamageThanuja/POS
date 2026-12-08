import "server-only";
import { DEVICE_COOKIE, type DeviceKind } from "@pos/contracts/auth";
import { sha256 } from "@pos/security/tokens";
import { sql } from "drizzle-orm";
import { readCookie } from "../cookies";
import { getDb } from "../db";
import { HttpError } from "../http";
import { inTenant } from "../tenant";

/** A registered (or pairing) device, resolved from its httpOnly cookie (NFR-06). */
export interface DeviceCtx {
  id: string;
  tenantId: string;
  outletId: string;
  outletName: string;
  kind: DeviceKind;
  name: string;
  status: "pending" | "active";
  registerId: string | null;
  stationId: string | null;
  lockedUntil: Date | null;
  pairingExpiresAt: Date | null;
}

/** Device token → tenant through the SECURITY DEFINER resolver, then the row under RLS. */
export async function deviceFromToken(token: string | undefined): Promise<DeviceCtx | null> {
  if (!token) return null;
  const hit = await getDb().db.execute<{ device_id: string; tenant_id: string }>(
    sql`select device_id, tenant_id from auth_device_tenant(${sha256(token)})`,
  );
  const found = hit[0];
  if (!found) return null;
  return inTenant(found.tenant_id, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      outlet_id: string;
      outlet_name: string;
      kind: DeviceKind;
      name: string;
      status: "pending" | "active";
      register_id: string | null;
      station_id: string | null;
      locked_until: Date | string | null;
      pairing_expires_at: Date | string | null;
    }>(sql`
      select d.id, d.outlet_id, o.name as outlet_name, d.kind, d.name, d.status, d.register_id,
             d.station_id, d.locked_until, d.pairing_expires_at
      from devices d join outlets o on o.id = d.outlet_id
      where d.id = ${found.device_id} and d.status in ('pending', 'active') and o.archived_at is null`);
    const d = rows[0];
    if (!d) return null;
    return {
      id: d.id,
      tenantId: found.tenant_id,
      outletId: d.outlet_id,
      outletName: d.outlet_name,
      kind: d.kind,
      name: d.name,
      status: d.status,
      registerId: d.register_id,
      stationId: d.station_id,
      lockedUntil: d.locked_until ? new Date(d.locked_until) : null,
      pairingExpiresAt: d.pairing_expires_at ? new Date(d.pairing_expires_at) : null,
    };
  });
}

export function deviceFromRequest(req: Request): Promise<DeviceCtx | null> {
  return deviceFromToken(readCookie(req, DEVICE_COOKIE));
}

/** The request's device, which must be paired (status active). */
export async function requireActiveDevice(req: Request): Promise<DeviceCtx> {
  const device = await deviceFromRequest(req);
  if (!device)
    throw new HttpError(401, "device_unknown", "This device is not registered. Pair it first.");
  if (device.status !== "active")
    throw new HttpError(
      401,
      "device_pending",
      "This device is waiting for a manager to approve it.",
    );
  return device;
}
