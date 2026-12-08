import "server-only";
import { sessionInfoSchema, type SessionInfo } from "@pos/contracts/auth";
import { sql } from "drizzle-orm";
import { inTenant } from "../tenant";
import type { SessionCtx } from "./session";

/** What the browser may know about its session (GET /api/auth/session and the server-rendered screens). */
export async function toSessionInfo(s: SessionCtx): Promise<SessionInfo> {
  const clockedInAt = await inTenant(s.tenantId, async (tx) => {
    const [last] = await tx.execute<{ kind: string; at: Date | string }>(sql`
      select kind, at from clock_events where user_id = ${s.user.id} order by at desc limit 1`);
    return last?.kind === "in" ? new Date(last.at).toISOString() : null;
  });
  return sessionInfoSchema.parse({
    user: { id: s.user.id, name: s.user.name, role: s.user.role },
    device: { id: s.device.id, name: s.device.name, kind: s.device.kind },
    csrfToken: s.csrfToken,
    idleLockSeconds: s.idleLockSeconds,
    clockedInAt,
  });
}
