import { loginSchema, SESSION_COOKIE } from "@pos/contracts/auth";
import { pinLookupKey, hashPin } from "@pos/security/pin";
import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { writeAudit } from "@/lib/server/audit";
import { requireActiveDevice } from "@/lib/server/auth/device";
import { checkPin, recordPinFailure } from "@/lib/server/auth/pin";
import { createSession, exemptFromIdle } from "@/lib/server/auth/session";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { setCookie } from "@/lib/server/cookies";
import { HttpError, json, readJson, route } from "@/lib/server/http";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { getIdleLockSeconds } from "@/lib/server/settings";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** W1 PIN login on a registered device (FR-USR-01, NFR-06). */
export const POST = route("auth.login", async (req) => {
  if (!rateLimit(`pin:${clientIp(req)}`, 60, 60_000))
    throw new HttpError(429, "rate_limited", "Too many attempts. Wait a minute.");
  const device = await requireActiveDevice(req);
  const body = await readJson(req, loginSchema);
  const requestId = req.headers.get(REQUEST_ID_HEADER);
  const user = await checkPin(device, body.pin, "login", { requestId });

  if (user.mustChangePin && !body.newPin) {
    throw new HttpError(409, "pin_change_required", "Choose a new PIN before you start.");
  }
  const newPin = user.mustChangePin ? body.newPin : undefined;

  const outcome = await inTenant(device.tenantId, async (tx) => {
    const actor = {
      tenantId: device.tenantId,
      outletId: device.outletId,
      userId: user.id,
      deviceId: device.id,
      requestId,
    };
    if (newPin) {
      // A PIN is unique within each outlet (FR-ADM-10): check every outlet the user works at.
      const outlets = await tx.execute<{ outlet_id: string }>(
        sql`select outlet_id from user_outlets where user_id = ${user.id}`,
      );
      const lookups = outlets.map((o) => ({
        outletId: o.outlet_id,
        key: pinLookupKey(env().PIN_PEPPER, o.outlet_id, newPin),
      }));
      for (const l of lookups) {
        const taken = await tx.execute(sql`
          select 1 from user_outlets where outlet_id = ${l.outletId} and pin_lookup = ${l.key} and user_id <> ${user.id}`);
        if (taken.length > 0) return "taken" as const;
      }
      await tx.execute(sql`
        update users set pin_hash = ${await hashPin(newPin)}, must_change_pin = false,
               updated_at = now(), updated_by = ${user.id}
        where id = ${user.id}`);
      for (const l of lookups) {
        await tx.execute(sql`
          update user_outlets set pin_lookup = ${l.key}, updated_at = now(), updated_by = ${user.id}
          where user_id = ${user.id} and outlet_id = ${l.outletId}`);
      }
      await writeAudit(tx, actor, {
        action: "auth.pin_changed",
        entityType: "user",
        entityId: user.id,
      });
    }
    const session = await createSession(tx, device, user, requestId);
    await writeAudit(tx, actor, {
      action: "auth.login",
      entityType: "session",
      entityId: session.id,
      after: { role: user.role },
    });
    return {
      session,
      idle: exemptFromIdle(device.kind, user.role)
        ? null
        : await getIdleLockSeconds(tx, device.outletId),
    };
  }).catch((e: unknown) => {
    // Two people choosing the same new PIN at once: the unique index decides (review fix 7).
    if (isUniqueViolation(e, "user_outlets_pin_uq")) return "taken" as const;
    throw e;
  });
  if (outcome === "taken") {
    // Counts as a wrong PIN so the uniqueness answer can't be used to probe other staff PINs.
    return recordPinFailure(
      device,
      "login",
      { requestId, actingUserId: user.id },
      {
        status: 409,
        code: "pin_taken",
        message: "That PIN can't be used. Choose another.",
      },
    );
  }
  const res = json({
    user: { id: user.id, name: user.name, role: user.role },
    csrfToken: outcome.session.csrf,
    idleLockSeconds: outcome.idle,
  });
  setCookie(res, SESSION_COOKIE, outcome.session.token);
  return res;
});
