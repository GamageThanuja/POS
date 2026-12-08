import { DEVICE_COOKIE, SESSION_COOKIE } from "@pos/contracts/auth";
import { sha256 } from "@pos/security/tokens";
import type postgres from "postgres";
import type { Authenticate, Principal } from "./server";

/** Seconds beyond the idle lock a session may stay unused (same rule as the web app). */
const IDLE_GRACE_SECONDS = 60;

function cookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim();
      return /^[A-Za-z0-9_-]{16,128}$/.test(v) ? v : undefined;
    }
  }
  return undefined;
}

/**
 * Socket.IO handshake for staff devices and kitchen screens (NFR-06,
 * docs/plans/M2.md): the same session and device cookies as the web app,
 * sent because realtime is served from the same origin behind Caddy. The
 * session must be open, on the device whose cookie came with it, and not
 * idle. Rooms come from the device (outlet, its station), never the client.
 */
export function sessionAuthenticator(sql: postgres.Sql): Authenticate {
  return async (handshake) => {
    const header = handshake.headers.cookie;
    const sessionToken = cookie(header, SESSION_COOKIE);
    const deviceToken = cookie(header, DEVICE_COOKIE);
    if (!sessionToken || !deviceToken) return null;
    const [found] = await sql<{ session_id: string; tenant_id: string }[]>`
      select session_id, tenant_id from auth_session_tenant(${sha256(sessionToken)})`;
    if (!found) return null;
    return (await sql.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${found.tenant_id}, true)`;
      const [row] = await tx<
        {
          outlet_id: string;
          device_id: string;
          kind: string;
          role: string;
          station_id: string | null;
          idle_s: number;
        }[]
      >`
        select d.outlet_id, d.id as device_id, d.kind, r.code as role, d.station_id,
               extract(epoch from now() - s.last_seen_at)::int as idle_s
        from sessions s
        join devices d on d.id = s.device_id
        join users u on u.id = s.user_id
        join roles r on r.id = u.role_id
        where s.id = ${found.session_id} and s.revoked_at is null and s.expires_at > now()
          and d.token_hash = ${sha256(deviceToken)} and d.status = 'active' and u.status = 'active'`;
      if (!row) return null;
      // Only kitchen staff on a kitchen screen skip the idle check (same rule as the web app).
      if (!(row.kind === "kds" && row.role === "kitchen")) {
        const [setting] = await tx<{ idle: number | null }[]>`
          select (value->>'idleLockSeconds')::int as idle from settings
          where outlet_id = ${row.outlet_id} and key = 'ordering' and effective_from <= now()
          order by effective_from desc limit 1`;
        if (row.idle_s > (setting?.idle ?? 120) + IDLE_GRACE_SECONDS) return null;
      }
      const principal: Principal = {
        kind: row.kind === "kds" ? "kds" : "staff",
        tenantId: found.tenant_id,
        outletId: row.outlet_id,
        deviceId: row.device_id,
        stationIds: row.station_id ? [row.station_id] : [],
      };
      return principal;
    })) as Principal | null;
  };
}
