import { DEVICE_COOKIE, deviceRegisterSchema } from "@pos/contracts/auth";
import { randomToken, sha256 } from "@pos/security/tokens";
import { sql } from "drizzle-orm";
import { writeAudit } from "@/lib/server/audit";
import { DEVICE_COOKIE_MAX_AGE, setCookie } from "@/lib/server/cookies";
import { getDb } from "@/lib/server/db";
import { HttpError, json, readJson, route } from "@/lib/server/http";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { getAuthSettings } from "@/lib/server/settings";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** At most this many unexpired pending devices per outlet. */
const MAX_PENDING = 20;

/**
 * Pairing step 1 (prompt §5.2): a new device asks to join an outlet. It gets a
 * pending device cookie; a manager activates it in step 2 (devices/approve).
 */
export const POST = route("devices.register", async (req) => {
  if (!rateLimit(`register:${clientIp(req)}`, 30, 10 * 60_000))
    throw new HttpError(429, "rate_limited", "Too many pairing attempts. Wait ten minutes.");
  const body = await readJson(req, deviceRegisterSchema);
  const [outlet] = await getDb().db.execute<{ outlet_id: string; tenant_id: string }>(
    sql`select outlet_id, tenant_id from auth_outlet_directory() where outlet_id = ${body.outletId}`,
  );
  if (!outlet) throw new HttpError(404, "not_found", "Outlet not found");
  const token = randomToken();
  const device = await inTenant(outlet.tenant_id, async (tx) => {
    const settings = await getAuthSettings(tx, outlet.outlet_id);
    const [pending] = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from devices
      where outlet_id = ${outlet.outlet_id} and status = 'pending' and pairing_expires_at > now()`);
    if ((pending?.n ?? 0) >= MAX_PENDING)
      throw new HttpError(429, "rate_limited", "Too many devices are waiting for approval.");
    const [row] = await tx.execute<{ id: string; pairing_expires_at: Date | string }>(sql`
      insert into devices (tenant_id, outlet_id, kind, name, status, token_hash, pairing_expires_at)
      values (${outlet.tenant_id}, ${outlet.outlet_id}, ${body.kind}, ${body.name}, 'pending',
              ${sha256(token)}, now() + make_interval(mins => ${settings.pairingTtlMinutes}))
      returning id, pairing_expires_at`);
    await writeAudit(
      tx,
      {
        tenantId: outlet.tenant_id,
        outletId: outlet.outlet_id,
        userId: null,
        deviceId: row!.id,
        requestId: req.headers.get(REQUEST_ID_HEADER),
      },
      {
        action: "device.registered",
        entityType: "device",
        entityId: row!.id,
        after: { name: body.name, kind: body.kind, ip: clientIp(req) },
      },
    );
    return row!;
  });
  const res = json(
    { id: device.id, pairingExpiresAt: new Date(device.pairing_expires_at).toISOString() },
    { status: 201 },
  );
  setCookie(res, DEVICE_COOKIE, token, DEVICE_COOKIE_MAX_AGE);
  return res;
});
