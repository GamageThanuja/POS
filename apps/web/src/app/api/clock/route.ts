import { clockResultSchema, clockSchema } from "@pos/contracts/auth";
import { sql } from "drizzle-orm";
import { writeAudit } from "@/lib/server/audit";
import { requireActiveDevice } from "@/lib/server/auth/device";
import { checkPin } from "@/lib/server/auth/pin";
import { HttpError, json, readJson, route } from "@/lib/server/http";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  hour: "2-digit",
  minute: "2-digit",
});

/** W1 Clock in / Clock out with a PIN, without logging in (FR-USR-07). */
export const POST = route("clock", async (req) => {
  if (!rateLimit(`pin:${clientIp(req)}`, 30, 60_000))
    throw new HttpError(429, "rate_limited", "Too many attempts. Wait a minute.");
  const device = await requireActiveDevice(req);
  const body = await readJson(req, clockSchema);
  const requestId = req.headers.get(REQUEST_ID_HEADER);
  const user = await checkPin(device, body.pin, "clock", { requestId });
  const at = await inTenant(device.tenantId, async (tx) => {
    // Serialise taps by the same person so a double tap can't clock in twice.
    await tx.execute(sql`select id from users where id = ${user.id} for update`);
    const [last] = await tx.execute<{ kind: string; at: Date | string }>(sql`
      select kind, at from clock_events where user_id = ${user.id} order by at desc limit 1`);
    const isIn = last?.kind === "in";
    if (body.kind === "in" && isIn)
      throw new HttpError(
        409,
        "conflict",
        `${user.name} is already clocked in since ${timeFmt.format(new Date(last.at))}.`,
      );
    if (body.kind === "out" && !isIn)
      throw new HttpError(409, "conflict", `${user.name} is not clocked in.`);
    const [row] = await tx.execute<{ id: string; at: Date | string }>(sql`
      insert into clock_events (tenant_id, outlet_id, user_id, device_id, kind, created_by, updated_by)
      values (${device.tenantId}, ${device.outletId}, ${user.id}, ${device.id}, ${body.kind}, ${user.id}, ${user.id})
      returning id, at`);
    await writeAudit(
      tx,
      {
        tenantId: device.tenantId,
        outletId: device.outletId,
        userId: user.id,
        deviceId: device.id,
        requestId,
      },
      { action: `clock.${body.kind}`, entityType: "clock_event", entityId: row!.id },
    );
    return new Date(row!.at).toISOString();
  });
  return json(clockResultSchema.parse({ user: { name: user.name }, kind: body.kind, at }), {
    status: 201,
  });
});
