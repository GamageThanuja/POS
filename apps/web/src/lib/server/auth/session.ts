import "server-only";
import { CSRF_HEADER, DEVICE_COOKIE, SESSION_COOKIE, type DeviceKind } from "@pos/contracts/auth";
import type { Role } from "@pos/core/auth";
import type { Transaction } from "@pos/db";
import { csrfToken, randomToken, sha256 } from "@pos/security/tokens";
import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { writeAudit, type AuditActor } from "../audit";
import { readCookie } from "../cookies";
import { getDb } from "../db";
import { HttpError } from "../http";
import { getAuthSettings, getIdleLockSeconds } from "../settings";
import { inTenant } from "../tenant";
import type { DeviceCtx } from "./device";
import type { PinUser } from "./pin";

/**
 * DB-backed sessions bound to a registered device (NFR-06, FR-USR-02;
 * docs/plans/M2.md). The cookie holds a random token; the database keeps
 * sha256(token). Each request must carry the session cookie *and* the cookie
 * of the device the session was opened on.
 */

/** Seconds a session may stay idle beyond the client lock before the server refuses it. */
export const IDLE_GRACE_SECONDS = 60;
/** last_seen_at is refreshed at most this often. */
const TOUCH_EVERY_MS = 15_000;

export interface SessionCtx {
  sessionId: string;
  tenantId: string;
  outletId: string;
  user: { id: string; name: string; role: Role; roleId: string };
  device: {
    id: string;
    name: string;
    kind: DeviceKind;
    registerId: string | null;
    stationId: string | null;
  };
  csrfToken: string;
  /** null: never idle-locks (KDS). */
  idleLockSeconds: number | null;
  requestId: string | null;
}

export function auditActor(s: SessionCtx): AuditActor {
  return {
    tenantId: s.tenantId,
    outletId: s.outletId,
    userId: s.user.id,
    deviceId: s.device.id,
    requestId: s.requestId,
  };
}

/**
 * The kitchen monitor stays up all service (M6). Owner 2026-12-11: kitchen staff
 * never time out, on any device (since POS1 every browser enrols as a terminal and
 * kitchen staff land on /kds). Anyone else still locks, also on a KDS device
 * (review fix 5).
 */
export function exemptFromIdle(_kind: DeviceKind, role: Role): boolean {
  return role === "kitchen";
}

/**
 * Opens a session for `user` on `device`, ending whoever was logged in there
 * (one person per device). The device row is locked first so two logins at
 * once can't both stay open (review fix 6).
 */
export async function createSession(
  tx: Transaction,
  device: DeviceCtx,
  user: PinUser,
  requestId: string | null,
): Promise<{ id: string; token: string; csrf: string; expiresAt: Date }> {
  const settings = await getAuthSettings(tx, device.outletId);
  await tx.execute(sql`select id from devices where id = ${device.id} for update`);
  const ended = await tx.execute<{ id: string; user_id: string }>(sql`
    update sessions set revoked_at = now(), updated_at = now(), updated_by = ${user.id}
    where device_id = ${device.id} and revoked_at is null
    returning id, user_id`);
  for (const old of ended) {
    await writeAudit(
      tx,
      {
        tenantId: device.tenantId,
        outletId: device.outletId,
        userId: old.user_id,
        deviceId: device.id,
        requestId,
      },
      {
        action: "auth.logout",
        entityType: "session",
        entityId: old.id,
        after: { reason: "replaced", by: user.id },
      },
    );
  }
  const token = randomToken();
  const csrf = csrfToken(env().SESSION_SECRET, token);
  const expiresAt = new Date(Date.now() + settings.sessionMaxHours * 3_600_000);
  const [row] = await tx.execute<{ id: string }>(sql`
    insert into sessions (tenant_id, user_id, device_id, token_hash, csrf_hash, expires_at, created_by, updated_by)
    values (${device.tenantId}, ${user.id}, ${device.id}, ${sha256(token)}, ${sha256(csrf)},
            ${expiresAt.toISOString()}, ${user.id}, ${user.id})
    returning id`);
  await tx.execute(sql`update devices set last_seen_at = now() where id = ${device.id}`);
  return { id: row!.id, token, csrf, expiresAt };
}

interface Tokens {
  session?: string;
  device?: string;
  requestId?: string | null;
}

/** Resolves and validates a session; throws 401 `unauthenticated` when it is missing, expired, idle or on another device. */
export async function sessionFromTokens(t: Tokens): Promise<SessionCtx> {
  const unauthenticated = () =>
    new HttpError(401, "unauthenticated", "Your session has ended. Enter your PIN.");
  if (!t.session || !t.device) throw unauthenticated();
  const sessionToken = t.session;
  const hit = await getDb().db.execute<{ session_id: string; tenant_id: string }>(
    sql`select session_id, tenant_id from auth_session_tenant(${sha256(sessionToken)})`,
  );
  const found = hit[0];
  if (!found) throw unauthenticated();

  const result = await inTenant(found.tenant_id, async (tx) => {
    const [row] = await tx.execute<{
      id: string;
      outlet_id: string;
      user_id: string;
      user_name: string;
      role: Role;
      role_id: string;
      device_id: string;
      device_name: string;
      kind: DeviceKind;
      register_id: string | null;
      station_id: string | null;
      last_seen_at: Date | string;
    }>(sql`
      select s.id, d.outlet_id, u.id as user_id, u.name as user_name, r.code as role, u.role_id,
             d.id as device_id, d.name as device_name, d.kind, d.register_id, d.station_id, s.last_seen_at
      from sessions s
      join devices d on d.id = s.device_id
      join users u on u.id = s.user_id
      join roles r on r.id = u.role_id
      where s.id = ${found.session_id} and s.revoked_at is null and s.expires_at > now()
        and d.token_hash = ${sha256(t.device!)} and d.status = 'active' and u.status = 'active'`);
    if (!row) return null;
    const idle = exemptFromIdle(row.kind, row.role)
      ? null
      : await getIdleLockSeconds(tx, row.outlet_id);
    const lastSeen = new Date(row.last_seen_at).getTime();
    const now = Date.now();
    if (idle !== null && now - lastSeen > (idle + IDLE_GRACE_SECONDS) * 1000) {
      await tx.execute(
        sql`update sessions set revoked_at = now(), updated_at = now() where id = ${row.id}`,
      );
      // The client normally locks first; this records a closed or tampered client (review fix 9).
      await writeAudit(
        tx,
        {
          tenantId: found.tenant_id,
          outletId: row.outlet_id,
          userId: row.user_id,
          deviceId: row.device_id,
          requestId: t.requestId ?? null,
        },
        {
          action: "auth.logout",
          entityType: "session",
          entityId: row.id,
          after: { reason: "idle_timeout" },
        },
      );
      return "idle" as const;
    }
    if (now - lastSeen > TOUCH_EVERY_MS) {
      await tx.execute(sql`update sessions set last_seen_at = now() where id = ${row.id}`);
    }
    return { row, idle };
  });
  if (result === null || result === "idle") throw unauthenticated();
  const { row, idle } = result;
  return {
    sessionId: row.id,
    tenantId: found.tenant_id,
    outletId: row.outlet_id,
    user: { id: row.user_id, name: row.user_name, role: row.role, roleId: row.role_id },
    device: {
      id: row.device_id,
      name: row.device_name,
      kind: row.kind,
      registerId: row.register_id,
      stationId: row.station_id,
    },
    csrfToken: csrfToken(env().SESSION_SECRET, sessionToken),
    idleLockSeconds: idle,
    requestId: t.requestId ?? null,
  };
}

/**
 * The request's session. Mutations must also send the session's CSRF token
 * (CLAUDE.md: CSRF protection on mutations).
 */
export async function requireSession(req: Request): Promise<SessionCtx> {
  const session = await sessionFromTokens({
    session: readCookie(req, SESSION_COOKIE),
    device: readCookie(req, DEVICE_COOKIE),
    requestId: req.headers.get(REQUEST_ID_HEADER),
  });
  if (req.method !== "GET" && req.method !== "HEAD") {
    const sent = Buffer.from(req.headers.get(CSRF_HEADER) ?? "");
    const expected = Buffer.from(session.csrfToken);
    if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
      throw new HttpError(403, "forbidden", "Missing or wrong CSRF token. Reload the page.");
    }
  }
  return session;
}
