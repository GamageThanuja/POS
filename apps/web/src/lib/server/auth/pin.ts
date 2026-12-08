import "server-only";
import type { Role } from "@pos/core/auth";
import { hashPin, pinLookupKey, verifyPin } from "@pos/security/pin";
import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { writeAudit } from "../audit";
import { HttpError } from "../http";
import { getAuthSettings } from "../settings";
import { inTenant } from "../tenant";
import type { DeviceCtx } from "./device";

/**
 * PIN checks with the per-device lockout (FR-USR-01, NFR-06; docs/plans/M2.md):
 * every PIN typed on a device (login, clock, manager approval, pairing) counts.
 * After `lockoutAttempts` wrong PINs the pad is locked for `lockoutSeconds`.
 * The failure counter commits in its own transaction so the refused request
 * can't roll it back.
 */

export interface PinUser {
  id: string;
  name: string;
  role: Role;
  roleId: string;
  mustChangePin: boolean;
}

export type PinPurpose = "login" | "clock" | "approval" | "pairing";

const FAILED_ACTION: Record<PinPurpose, string> = {
  login: "auth.login_failed",
  clock: "clock.failed",
  approval: "approval.refused",
  pairing: "device.approve_failed",
};

/** A real argon2id hash of a PIN nobody has, so a miss costs the same time as a hit. */
let dummyHash: Promise<string> | undefined;

export function lockedError(until: Date): HttpError {
  return new HttpError(
    423,
    "locked",
    "Too many wrong PINs. This device is locked for a few minutes.",
    { lockedUntil: until.toISOString() },
  );
}

export interface PinCheckOptions {
  requestId: string | null;
  /** Who was at the device (approval: the requesting user). */
  actingUserId?: string | null;
}

/** The device fields a PIN check needs (a session's device works too). */
export type PinDevice = Pick<DeviceCtx, "id" | "tenantId" | "outletId">;

export async function checkPin(
  device: PinDevice,
  pin: string,
  purpose: PinPurpose,
  opts: PinCheckOptions,
): Promise<PinUser> {
  const lookup = pinLookupKey(env().PIN_PEPPER, device.outletId, pin);
  const { lockedUntil, candidate } = await inTenant(device.tenantId, async (tx) => {
    const [dev] = await tx.execute<{ locked_until: Date | string | null }>(
      sql`select locked_until from devices where id = ${device.id}`,
    );
    const [u] = await tx.execute<{
      id: string;
      name: string;
      role: Role;
      role_id: string;
      pin_hash: string;
      must_change_pin: boolean;
    }>(sql`
      select u.id, u.name, r.code as role, u.role_id, u.pin_hash, u.must_change_pin
      from user_outlets uo
      join users u on u.id = uo.user_id
      join roles r on r.id = u.role_id
      where uo.outlet_id = ${device.outletId} and uo.pin_lookup = ${lookup} and u.status = 'active'`);
    return {
      lockedUntil: dev?.locked_until ? new Date(dev.locked_until) : null,
      candidate: u,
    };
  });
  if (lockedUntil && lockedUntil > new Date()) throw lockedError(lockedUntil);

  let ok = false;
  if (candidate) {
    ok = await verifyPin(candidate.pin_hash, pin);
  } else {
    dummyHash ??= hashPin("000000");
    await verifyPin(await dummyHash, pin); // result ignored: timing only
  }

  if (ok && candidate) {
    await inTenant(device.tenantId, (tx) =>
      tx.execute(sql`
        update devices set failed_pin_attempts = 0, locked_until = null, updated_at = now()
        where id = ${device.id} and (failed_pin_attempts <> 0 or locked_until is not null)`),
    );
    return {
      id: candidate.id,
      name: candidate.name,
      role: candidate.role,
      roleId: candidate.role_id,
      mustChangePin: candidate.must_change_pin,
    };
  }

  return recordPinFailure(device, purpose, opts);
}

/** Counts a wrong PIN towards the device lockout, audits it and throws wrong_pin or locked. */
export async function recordPinFailure(
  device: PinDevice,
  purpose: PinPurpose,
  opts: PinCheckOptions,
  refusal: { status: number; code: "wrong_pin" | "pin_taken"; message: string } = {
    status: 401,
    code: "wrong_pin",
    message: "Wrong PIN",
  },
): Promise<never> {
  const result = await inTenant(device.tenantId, async (tx) => {
    const settings = await getAuthSettings(tx, device.outletId);
    const [row] = await tx.execute<{ attempts: number; locked_until: Date | string | null }>(sql`
      update devices set
        failed_pin_attempts = case when failed_pin_attempts + 1 >= ${settings.lockoutAttempts}
                                   then 0 else failed_pin_attempts + 1 end,
        locked_until = case when failed_pin_attempts + 1 >= ${settings.lockoutAttempts}
                            then now() + make_interval(secs => ${settings.lockoutSeconds})
                            else locked_until end,
        updated_at = now()
      where id = ${device.id}
      returning failed_pin_attempts as attempts, locked_until`);
    const actor = {
      tenantId: device.tenantId,
      outletId: device.outletId,
      userId: opts.actingUserId ?? null,
      deviceId: device.id,
      requestId: opts.requestId,
    };
    await writeAudit(tx, actor, {
      action: FAILED_ACTION[purpose],
      entityType: "device",
      entityId: device.id,
    });
    const locked = row?.locked_until ? new Date(row.locked_until) : null;
    if (locked && locked > new Date()) {
      await writeAudit(tx, actor, {
        action: "auth.lockout",
        entityType: "device",
        entityId: device.id,
        after: { lockedUntil: locked.toISOString(), attempts: settings.lockoutAttempts },
      });
      return { locked };
    }
    return { left: settings.lockoutAttempts - (row?.attempts ?? 0) };
  });
  if ("locked" in result && result.locked) throw lockedError(result.locked);
  throw new HttpError(refusal.status, refusal.code, refusal.message, {
    attemptsLeft: "left" in result ? result.left : 0,
  });
}
