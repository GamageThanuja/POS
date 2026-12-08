import { DEVICE_COOKIE, deviceApproveSchema } from "@pos/contracts/auth";
import { canApprove } from "@pos/core/auth";
import { randomToken, sha256 } from "@pos/security/tokens";
import { sql } from "drizzle-orm";
import { writeAudit } from "@/lib/server/audit";
import { deviceFromRequest } from "@/lib/server/auth/device";
import { loadMatrix } from "@/lib/server/auth/permissions";
import { checkPin } from "@/lib/server/auth/pin";
import { DEVICE_COOKIE_MAX_AGE, setCookie } from "@/lib/server/cookies";
import { badRequest, HttpError, json, readJson, route } from "@/lib/server/http";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/**
 * Pairing step 2 (prompt §5.2): a manager approves this device with their PIN
 * on the device itself. The device token is rotated on activation.
 */
export const POST = route("devices.approve", async (req) => {
  const device = await deviceFromRequest(req);
  if (!device) throw new HttpError(401, "device_unknown", "Start pairing again.");
  if (device.status !== "pending")
    throw new HttpError(409, "conflict", "This device is already paired.");
  if (!device.pairingExpiresAt || device.pairingExpiresAt <= new Date())
    throw new HttpError(410, "expired", "Pairing expired. Start again.");
  const body = await readJson(req, deviceApproveSchema);
  if ((device.kind === "terminal") !== (body.registerId !== undefined))
    throw badRequest(
      device.kind === "terminal"
        ? "Choose the counter for this terminal"
        : "Only a terminal has a counter",
    );
  if ((device.kind === "kds") !== (body.stationId !== undefined))
    throw badRequest(
      device.kind === "kds"
        ? "Choose the station for this kitchen screen"
        : "Only a kitchen screen has a station",
    );

  const requestId = req.headers.get(REQUEST_ID_HEADER);
  const approver = await checkPin(device, body.pin, "pairing", { requestId });
  const token = randomToken();
  const outcome = await inTenant(device.tenantId, async (tx) => {
    const actor = {
      tenantId: device.tenantId,
      outletId: device.outletId,
      userId: approver.id,
      deviceId: device.id,
      requestId,
    };
    if (!canApprove(await loadMatrix(tx), approver.role, "device.approve")) {
      await writeAudit(tx, actor, {
        action: "device.approve_failed",
        entityType: "device",
        entityId: device.id,
        after: { reason: "role" },
      });
      return "denied" as const;
    }
    const valid = async (table: "registers" | "stations", id: string | undefined) => {
      if (!id) return true;
      const rows = await tx.execute(
        sql`select 1 from ${sql.identifier(table)} where id = ${id} and outlet_id = ${device.outletId} and archived_at is null`,
      );
      return rows.length === 1;
    };
    if (!(await valid("registers", body.registerId)) || !(await valid("stations", body.stationId)))
      throw badRequest("Unknown counter or station");
    const updated = await tx.execute(sql`
      update devices set status = 'active', register_id = ${body.registerId ?? null},
             station_id = ${body.stationId ?? null}, approved_by = ${approver.id},
             token_hash = ${sha256(token)}, pairing_expires_at = null, last_seen_at = now(),
             updated_at = now(), updated_by = ${approver.id}
      where id = ${device.id} and status = 'pending' returning id`);
    if (updated.length !== 1)
      throw new HttpError(409, "conflict", "This device is already paired.");
    await writeAudit(tx, actor, {
      action: "device.approved",
      entityType: "device",
      entityId: device.id,
      approverId: approver.id,
      after: {
        name: device.name,
        kind: device.kind,
        registerId: body.registerId ?? null,
        stationId: body.stationId ?? null,
      },
    });
    return "ok" as const;
  });
  if (outcome === "denied")
    throw new HttpError(
      403,
      "forbidden",
      `${approver.name} can't approve devices. A manager must.`,
    );
  const res = json({ status: "active" });
  setCookie(res, DEVICE_COOKIE, token, DEVICE_COOKIE_MAX_AGE);
  return res;
});
