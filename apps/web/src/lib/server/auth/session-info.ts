import "server-only";
import { sessionInfoSchema, type SessionInfo } from "@pos/contracts/auth";
import type { SessionCtx } from "./session";

/** What the browser may know about its session (GET /api/auth/session and the server-rendered screens). */
export function toSessionInfo(s: SessionCtx): SessionInfo {
  return sessionInfoSchema.parse({
    user: { id: s.user.id, name: s.user.name, role: s.user.role },
    device: { id: s.device.id, name: s.device.name, kind: s.device.kind },
    csrfToken: s.csrfToken,
    idleLockSeconds: s.idleLockSeconds,
  });
}
