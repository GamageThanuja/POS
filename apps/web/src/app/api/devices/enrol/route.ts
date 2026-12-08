import { DEVICE_COOKIE, enrolResultSchema } from "@pos/contracts/auth";
import { randomToken, sha256 } from "@pos/security/tokens";
import { sql } from "drizzle-orm";
import { writeAudit } from "@/lib/server/audit";
import { deviceFromRequest } from "@/lib/server/auth/device";
import { DEVICE_COOKIE_MAX_AGE, setCookie } from "@/lib/server/cookies";
import { getDb } from "@/lib/server/db";
import { HttpError, json, route } from "@/lib/server/http";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/**
 * POS1 (owner, 2026-12-08; docs/plans/POS1.md §1): no device pairing for now.
 * A browser without an active device enrols itself as a terminal on the
 * outlet's first counter, so sessions, the per-device PIN lockout and bill
 * numbers per register keep working. Rate-limited per address so that
 * dropping the cookie can't be used to reset the PIN lockout.
 */
export const POST = route("devices.enrol", async (req) => {
  const existing = await deviceFromRequest(req);
  if (existing?.status === "active") {
    return json(
      enrolResultSchema.parse({
        device: { id: existing.id, name: existing.name, kind: existing.kind },
        outlet: { id: existing.outletId, name: existing.outletName },
      }),
    );
  }
  if (!rateLimit(`enrol:${clientIp(req)}`, 10, 10 * 60_000))
    throw new HttpError(429, "rate_limited", "Too many new devices from here. Wait ten minutes.");

  const outlets = await getDb().db.execute<{ outlet_id: string; tenant_id: string; name: string }>(
    sql`select outlet_id, tenant_id, name from auth_outlet_directory()`,
  );
  if (outlets.length !== 1)
    throw new HttpError(
      409,
      "conflict",
      outlets.length === 0
        ? "No outlet is set up on this server."
        : "This server runs several outlets; device setup for that comes later.",
    );
  const outlet = outlets[0]!;
  const token = randomToken();
  const device = await inTenant(outlet.tenant_id, async (tx) => {
    const [register] = await tx.execute<{ id: string }>(sql`
      select id from registers
      where outlet_id = ${outlet.outlet_id} and archived_at is null order by code limit 1`);
    if (!register) throw new HttpError(409, "conflict", "No counter is set up for this outlet.");
    const [n] = await tx.execute<{ n: number }>(
      sql`select app_next_number(${outlet.outlet_id}, 'device') as n`,
    );
    const name = `Terminal ${n!.n}`;
    const [row] = await tx.execute<{ id: string }>(sql`
      insert into devices (tenant_id, outlet_id, kind, name, status, register_id, token_hash, last_seen_at)
      values (${outlet.tenant_id}, ${outlet.outlet_id}, 'terminal', ${name}, 'active',
              ${register.id}, ${sha256(token)}, now())
      returning id`);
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
        action: "device.enrolled",
        entityType: "device",
        entityId: row!.id,
        after: { name, kind: "terminal", registerId: register.id, ip: clientIp(req) },
      },
    );
    return { id: row!.id, name };
  });
  const res = json(
    enrolResultSchema.parse({
      device: { id: device.id, name: device.name, kind: "terminal" },
      outlet: { id: outlet.outlet_id, name: outlet.name },
    }),
    { status: 201 },
  );
  setCookie(res, DEVICE_COOKIE, token, DEVICE_COOKIE_MAX_AGE);
  return res;
});
