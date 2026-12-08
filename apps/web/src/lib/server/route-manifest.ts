import type { Permission } from "@pos/core/auth";

/**
 * Every API route with who may call it (CLAUDE.md rule 13; prompt §9.4). The
 * authorization-matrix test fails when a route file has no entry here, and
 * checks each entry against every role. Add new routes as they are built.
 *
 * - public: anyone (health, the pairing directory)
 * - device: a paired device cookie, no session (PIN pad actions)
 * - session: a logged-in user on a paired device
 * - permission: the session user's role must allow it (or get approval)
 * - approverPermission: the PIN typed in must belong to a role allowed to do it
 */
export interface RouteSpec {
  path: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  auth: "public" | "pairing" | "device" | "session";
  permission?: Permission;
  approverPermission?: Permission | "any";
}

export const ROUTES: RouteSpec[] = [
  { path: "/api/health", method: "GET", auth: "public" },
  { path: "/api/health/ready", method: "GET", auth: "public" },
  { path: "/api/devices/outlets", method: "GET", auth: "public" },
  { path: "/api/devices/register", method: "POST", auth: "public" },
  { path: "/api/devices/me", method: "GET", auth: "pairing" },
  {
    path: "/api/devices/approve",
    method: "POST",
    auth: "pairing",
    approverPermission: "device.approve",
  },
  { path: "/api/auth/login", method: "POST", auth: "device" },
  { path: "/api/clock", method: "POST", auth: "device" },
  { path: "/api/auth/session", method: "GET", auth: "session" },
  { path: "/api/auth/logout", method: "POST", auth: "session" },
  { path: "/api/approvals", method: "POST", auth: "session", approverPermission: "any" },
];
