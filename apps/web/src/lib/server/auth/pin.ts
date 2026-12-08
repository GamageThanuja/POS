import "server-only";
import type { Settings } from "@pos/contracts/settings";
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
 * PIN checks with the per-device lockout (FR-USR-01, NFR-06; docs/plans/M2.md,
 * review fixes 1–3). Every PIN typed on a device (login, clock, manager
 * approval, pairing) counts:
 *
 * - An attempt is *reserved* (counter + 1) atomically before the slow argon2
 *   verify, so parallel guesses can't all pass a "not locked" check.
 * - Failures are counted within a rolling window; a later success does not
 *   wipe them. Only a success that grants something (`accept`) refunds its
 *   own reserved attempt, so "4 wrong + my own PIN" can't be repeated forever.
 * - Reaching `lockoutAttempts` in the window locks the device's PIN pad for
 *   `lockoutSeconds`.
 */

export interface PinUser {
  id: string;
  name: string;
  role: Role;
  roleId: string;
  mustChangePin: boolean;
}

export type PinPurpose = "login" | "clock" | "approval" | "pairing";

/** Failures older than this no longer count towards the lockout. */
export const FAILURE_WINDOW_SECONDS = 15 * 60;

const FAILED_ACTION: Record<PinPurpose, string> = {
  login: "auth.login_failed",
  clock: "clock.failed",
  approval: "approval.refused",
  pairing: "device.approve_failed",
};

/** The device fields a PIN check needs (a session's device works too). */
export type PinDevice = Pick<DeviceCtx, "id" | "tenantId" | "outletId">;

export interface Refusal {
  status: number;
  code: "wrong_pin" | "pin_taken";
  message: string;
}

const WRONG_PIN: Refusal = { status: 401, code: "wrong_pin", message: "Wrong PIN" };

export interface PinCheckOptions {
  requestId: string | null;
  /** Who was at the device (approval: the requesting user). */
  actingUserId?: string | null;
  /**
   * Whether the matched user may do what the PIN is for. A refused match
   * counts as a wrong PIN and gets the same answer (no "whose PIN" oracle).
   */
  accept?: (user: PinUser) => boolean;
  /** The answer for a refused match (default: "Wrong PIN"). */
  refusal?: Refusal;
}

/** A real argon2id hash of a PIN nobody has, so a miss costs the same time as a hit. */
let dummyHash: Promise<string> | undefined;

export function lockedError(until: Date): HttpError {
  return new HttpError(
    423,
    "locked",
    "Too many wrong PINs. This device is locked for a few minutes.",
    {
      lockedUntil: until.toISOString(),
    },
  );
}

interface Reservation {
  attempts: number;
  settings: Settings["auth"];
}

/** Counts one attempt against the device, or throws `locked`. */
async function reserveAttempt(device: PinDevice): Promise<Reservation> {
  const result = await inTenant<Reservation | { lockedUntil: Date }>(
    device.tenantId,
    async (tx) => {
      const settings = await getAuthSettings(tx, device.outletId);
      const [row] = await tx.execute<{ attempts: number }>(sql`
      update devices set
        failed_pin_attempts = case
          when failed_pin_since is null
            or failed_pin_since <= now() - make_interval(secs => ${FAILURE_WINDOW_SECONDS})
          then 1 else failed_pin_attempts + 1 end,
        failed_pin_since = case
          when failed_pin_since is null
            or failed_pin_since <= now() - make_interval(secs => ${FAILURE_WINDOW_SECONDS})
          then now() else failed_pin_since end,
        updated_at = now()
      where id = ${device.id} and (locked_until is null or locked_until <= now())
      returning failed_pin_attempts as attempts`);
      if (row) return { attempts: row.attempts, settings };
      const [locked] = await tx.execute<{ locked_until: Date | string | null }>(
        sql`select locked_until from devices where id = ${device.id}`,
      );
      return { lockedUntil: locked?.locked_until ? new Date(locked.locked_until) : new Date() };
    },
  );
  if ("lockedUntil" in result) throw lockedError(result.lockedUntil);
  return result;
}

/** Records a failed attempt (already reserved), locks the device at the limit, and throws. */
async function fail(
  device: PinDevice,
  r: Reservation,
  purpose: PinPurpose,
  opts: PinCheckOptions,
  refusal: Refusal,
  matched?: PinUser,
): Promise<never> {
  const locked = await inTenant(device.tenantId, async (tx) => {
    const actor = {
      tenantId: device.tenantId,
      outletId: device.outletId,
      userId: opts.actingUserId ?? null,
      deviceId: device.id,
      requestId: opts.requestId,
    };
    // A matched but refused PIN is recorded with whose it was, for the audit trail only.
    await writeAudit(tx, actor, {
      action: FAILED_ACTION[purpose],
      entityType: "device",
      entityId: device.id,
      ...(matched ? { approverId: matched.id, after: { reason: "not_allowed" } } : {}),
    });
    if (r.attempts < r.settings.lockoutAttempts) return null;
    const [row] = await tx.execute<{ locked_until: Date | string }>(sql`
      update devices set
        locked_until = now() + make_interval(secs => ${r.settings.lockoutSeconds}),
        failed_pin_attempts = 0, failed_pin_since = null, updated_at = now()
      where id = ${device.id}
      returning locked_until`);
    const until = new Date(row!.locked_until);
    await writeAudit(tx, actor, {
      action: "auth.lockout",
      entityType: "device",
      entityId: device.id,
      after: { lockedUntil: until.toISOString(), attempts: r.settings.lockoutAttempts },
    });
    return until;
  });
  if (locked) throw lockedError(locked);
  throw new HttpError(refusal.status, refusal.code, refusal.message, {
    attemptsLeft: Math.max(0, r.settings.lockoutAttempts - r.attempts),
  });
}

export async function checkPin(
  device: PinDevice,
  pin: string,
  purpose: PinPurpose,
  opts: PinCheckOptions,
): Promise<PinUser> {
  const r = await reserveAttempt(device);
  // More guesses in flight than the limit allows: refuse without verifying.
  if (r.attempts > r.settings.lockoutAttempts)
    return fail(device, r, purpose, opts, opts.refusal ?? WRONG_PIN);

  const lookup = pinLookupKey(env().PIN_PEPPER, device.outletId, pin);
  const candidate = await inTenant(device.tenantId, async (tx) => {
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
    return u;
  });

  let ok = false;
  if (candidate) {
    ok = await verifyPin(candidate.pin_hash, pin);
  } else {
    dummyHash ??= hashPin("000000");
    await verifyPin(await dummyHash, pin); // result ignored: timing only
  }
  // A wrong PIN and a refused match get the same answer (no "whose PIN" oracle).
  const refusal = opts.refusal ?? WRONG_PIN;
  if (!ok || !candidate) return fail(device, r, purpose, opts, refusal);

  const user: PinUser = {
    id: candidate.id,
    name: candidate.name,
    role: candidate.role,
    roleId: candidate.role_id,
    mustChangePin: candidate.must_change_pin,
  };
  if (opts.accept && !opts.accept(user)) {
    return fail(device, r, purpose, opts, refusal, user);
  }
  // Granted: refund this attempt only; earlier failures in the window still count.
  await inTenant(device.tenantId, (tx) =>
    tx.execute(sql`
      update devices set failed_pin_attempts = greatest(failed_pin_attempts - 1, 0), updated_at = now()
      where id = ${device.id}`),
  );
  return user;
}

/** Counts a refusal after a correct PIN (e.g. a new PIN that is taken) as a failed attempt, and throws. */
export async function recordPinFailure(
  device: PinDevice,
  purpose: PinPurpose,
  opts: PinCheckOptions,
  refusal: Refusal = WRONG_PIN,
): Promise<never> {
  const r = await reserveAttempt(device);
  return fail(device, r, purpose, opts, refusal);
}
