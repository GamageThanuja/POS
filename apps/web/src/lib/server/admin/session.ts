import "server-only";
import { BO_SESSION_COOKIE, CSRF_HEADER } from "@pos/contracts/auth";
import type { Role } from "@pos/core/auth";
import { hashPassword, verifyPassword } from "@pos/security/password";
import { csrfToken, randomToken, sha256 } from "@pos/security/tokens";
import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { writeAudit, type AuditActor } from "../audit";
import { readCookie } from "../cookies";
import { getDb } from "../db";
import { HttpError } from "../http";
import { inTenant } from "../tenant";

/**
 * Back-office sessions (PHASE2_DECISIONS B1, B2; docs/plans/P2-QR.md §4).
 * Owners and managers log in with email and password; POS staff never do, and a
 * POS PIN or session cookie never opens the back office. Five wrong passwords in
 * a row lock the login for 15 minutes. The cookie holds a random token; the
 * database keeps sha256(token). Owner TOTP comes with P2-1.
 */

export const BO_ROLES: readonly Role[] = ["owner", "manager"];
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const SESSION_HOURS = 12;
const IDLE_MINUTES = 60;
const TOUCH_EVERY_MS = 60_000;

export interface AdminCtx {
  sessionId: string;
  tenantId: string;
  outletId: string;
  user: { id: string; name: string; role: Role };
  csrfToken: string;
  requestId: string | null;
}

export function adminActor(a: AdminCtx): AuditActor {
  return {
    tenantId: a.tenantId,
    outletId: a.outletId,
    userId: a.user.id,
    deviceId: null,
    requestId: a.requestId,
  };
}

const wrong = () => new HttpError(401, "unauthenticated", "Wrong email or password.");

let dummyHash: Promise<string> | undefined;
/** Spends the same argon2 time for an unknown email, so timing doesn't reveal accounts. */
async function burnTime(password: string) {
  dummyHash ??= hashPassword("not-a-real-password");
  await verifyPassword(await dummyHash, password);
}

/** Checks the password and opens a session; throws 401 or 423 (locked) otherwise. */
export async function adminLogin(
  email: string,
  password: string,
  requestId: string | null,
): Promise<{ token: string; csrf: string; user: AdminCtx["user"] }> {
  const hits = await getDb().db.execute<{ user_id: string; tenant_id: string }>(
    sql`select user_id, tenant_id from auth_bo_user(${email})`,
  );
  // An email on two tenants is ambiguous: refuse rather than guess.
  if (hits.length !== 1) {
    await burnTime(password);
    throw wrong();
  }
  const { user_id: userId, tenant_id: tenantId } = hits[0]!;

  const outcome = await inTenant(tenantId, async (tx) => {
    const [u] = await tx.execute<{
      name: string;
      role: Role;
      status: string;
      password_hash: string;
      password_failures: number;
      locked: boolean;
      outlet_id: string | null;
    }>(sql`
      select u.name, r.code as role, u.status, u.password_hash, u.password_failures,
             coalesce(u.password_locked_until > now(), false) as locked,
             (select uo.outlet_id from user_outlets uo where uo.user_id = u.id
              order by uo.created_at limit 1) as outlet_id
      from users u join roles r on r.id = u.role_id
      where u.id = ${userId}
      for update of u`);
    if (!u) return { kind: "wrong" as const };
    const actor: AuditActor = {
      tenantId,
      outletId: u.outlet_id,
      userId,
      deviceId: null,
      requestId,
    };
    if (u.locked) return { kind: "locked" as const };
    const ok =
      (await verifyPassword(u.password_hash, password)) &&
      u.status === "active" &&
      BO_ROLES.includes(u.role) &&
      u.outlet_id !== null;
    if (!ok) {
      const failures = u.password_failures + 1;
      const lock = failures >= MAX_FAILURES;
      await tx.execute(sql`
        update users set password_failures = ${lock ? 0 : failures},
               password_locked_until = ${lock ? sql`now() + make_interval(mins => ${LOCK_MINUTES})` : null}
        where id = ${userId}`);
      await writeAudit(tx, actor, {
        action: lock ? "auth.bo_locked" : "auth.bo_login_failed",
        entityType: "user",
        entityId: userId,
        after: { failures },
      });
      return lock ? { kind: "locked" as const } : { kind: "wrong" as const };
    }
    await tx.execute(sql`
      update users set password_failures = 0, password_locked_until = null where id = ${userId}`);
    const token = randomToken();
    const csrf = csrfToken(env().SESSION_SECRET, token);
    const [row] = await tx.execute<{ id: string }>(sql`
      insert into bo_sessions (tenant_id, user_id, token_hash, csrf_hash, expires_at, created_by, updated_by)
      values (${tenantId}, ${userId}, ${sha256(token)}, ${sha256(csrf)},
              now() + make_interval(hours => ${SESSION_HOURS}), ${userId}, ${userId})
      returning id`);
    await writeAudit(tx, actor, {
      action: "auth.bo_login",
      entityType: "bo_session",
      entityId: row!.id,
      after: { role: u.role },
    });
    return { kind: "ok" as const, token, csrf, user: { id: userId, name: u.name, role: u.role } };
  });
  if (outcome.kind === "wrong") throw wrong();
  if (outcome.kind !== "ok")
    throw new HttpError(
      423 as number,
      "locked",
      `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`,
    );
  return outcome;
}

const ended = () =>
  new HttpError(401, "unauthenticated", "Your back-office session has ended. Log in again.");

/** The back-office session of a cookie token, or 401. */
export async function adminFromToken(
  token: string | undefined,
  requestId: string | null = null,
): Promise<AdminCtx> {
  if (!token) throw ended();
  const [hit] = await getDb().db.execute<{ session_id: string; tenant_id: string }>(
    sql`select session_id, tenant_id from auth_bo_session_tenant(${sha256(token)})`,
  );
  if (!hit) throw ended();
  const row = await inTenant(hit.tenant_id, async (tx) => {
    const [r] = await tx.execute<{
      user_id: string;
      name: string;
      role: Role;
      outlet_id: string | null;
      idle: boolean;
      touch: boolean;
    }>(sql`
      select u.id as user_id, u.name, r.code as role,
             (select uo.outlet_id from user_outlets uo where uo.user_id = u.id
              order by uo.created_at limit 1) as outlet_id,
             s.last_seen_at < now() - make_interval(mins => ${IDLE_MINUTES}) as idle,
             s.last_seen_at < now() - make_interval(secs => ${TOUCH_EVERY_MS / 1000}) as touch
      from bo_sessions s
      join users u on u.id = s.user_id
      join roles r on r.id = u.role_id
      where s.id = ${hit.session_id} and s.revoked_at is null and s.expires_at > now()
        and u.status = 'active'`);
    if (!r || !BO_ROLES.includes(r.role) || !r.outlet_id) return null;
    if (r.idle) {
      await tx.execute(
        sql`update bo_sessions set revoked_at = now(), updated_at = now() where id = ${hit.session_id}`,
      );
      return null;
    }
    if (r.touch)
      await tx.execute(
        sql`update bo_sessions set last_seen_at = now() where id = ${hit.session_id}`,
      );
    return r;
  });
  if (!row) throw ended();
  return {
    sessionId: hit.session_id,
    tenantId: hit.tenant_id,
    outletId: row.outlet_id!,
    user: { id: row.user_id, name: row.name, role: row.role },
    csrfToken: csrfToken(env().SESSION_SECRET, token),
    requestId,
  };
}

/** The request's back-office session; mutations must carry its CSRF token. */
export async function requireAdmin(req: Request, roles: readonly Role[] = BO_ROLES) {
  const a = await adminFromToken(
    readCookie(req, BO_SESSION_COOKIE),
    req.headers.get(REQUEST_ID_HEADER),
  );
  if (req.method !== "GET" && req.method !== "HEAD") {
    const sent = Buffer.from(req.headers.get(CSRF_HEADER) ?? "");
    const expected = Buffer.from(a.csrfToken);
    if (sent.length !== expected.length || !timingSafeEqual(sent, expected))
      throw new HttpError(403, "forbidden", "Missing or wrong CSRF token. Reload the page.");
  }
  if (!roles.includes(a.user.role))
    throw new HttpError(403, "forbidden", "Only the owner may do this.");
  return a;
}

export async function adminLogout(a: AdminCtx) {
  await inTenant(a.tenantId, async (tx) => {
    await tx.execute(
      sql`update bo_sessions set revoked_at = now(), updated_at = now(), updated_by = ${a.user.id}
          where id = ${a.sessionId}`,
    );
    await writeAudit(tx, adminActor(a), {
      action: "auth.bo_logout",
      entityType: "bo_session",
      entityId: a.sessionId,
    });
  });
}
