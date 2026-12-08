import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  canApprove,
  checkPermission,
  DEFAULT_MATRIX,
  PERMISSIONS,
  ROLES,
  type Role,
} from "@pos/core/auth";
import { SEED_OUTLET_ID } from "@pos/db/seed-data";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freshLimits, TestClient } from "../../../test/client";
import { ROUTES, type RouteSpec } from "./route-manifest";
import { deviceFromToken } from "./auth/device";
import { inTenant } from "./tenant";
import { sql } from "drizzle-orm";

async function resetLockout(c: TestClient) {
  const d = await deviceFromToken(c.deviceToken);
  await inTenant(d!.tenantId, (tx) =>
    tx.execute(
      sql`update devices set failed_pin_attempts = 0, failed_pin_since = null, locked_until = null where id = ${d!.id}`,
    ),
  );
}

/**
 * Authorization matrix (prompt §9.4, CLAUDE.md rule 13): every API route ×
 * every role. Later milestones add their routes to route-manifest.ts and this
 * test covers them without changes: unauthenticated calls are refused, and
 * permissioned routes allow exactly the roles DEFAULT_MATRIX allows.
 */
const enabled = !!process.env.TEST_DATABASE_URL;
const API_DIR = path.resolve(__dirname, "../../app/api");
const PINS: Record<Role, string> = {
  owner: "1111",
  manager: "2222",
  cashier: "3333",
  waiter: "4444",
  kitchen: "5555",
};
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type Handler = (
  req: Request,
  ctx: { params: Promise<Record<string, string>> },
) => Promise<Response>;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

const toPath = (file: string) =>
  "/api" +
  path
    .dirname(path.relative(API_DIR, file))
    .split(path.sep)
    .map((p) => `/${p}`)
    .join("")
    .replace(/^\/\.$/, "");

async function handlerFor(spec: RouteSpec): Promise<Handler> {
  const mod = (await import(
    path.join(API_DIR, spec.path.replace(/^\/api/, ""), "route.ts")
  )) as Record<string, Handler>;
  const h = mod[spec.method];
  if (!h) throw new Error(`${spec.method} ${spec.path} is not exported`);
  return h;
}

describe("route manifest", () => {
  it("lists every exported API handler, and nothing that doesn't exist", async () => {
    const exported: string[] = [];
    for (const file of routeFiles(API_DIR)) {
      const mod = (await import(file)) as Record<string, unknown>;
      for (const m of METHODS)
        if (typeof mod[m] === "function") exported.push(`${m} ${toPath(file)}`);
    }
    expect(exported.sort()).toEqual(ROUTES.map((r) => `${r.method} ${r.path}`).sort());
  });
});

describe.skipIf(!enabled)("authorization matrix (integration)", () => {
  /** One paired terminal per role, each logged in. */
  const clients = {} as Record<Role, TestClient>;

  beforeAll(async () => {
    freshLimits();
    for (const role of ROLES) {
      const c = new TestClient();
      await c.pair(SEED_OUTLET_ID, "terminal", PINS.manager, `Matrix ${role}`);
      const r = await c.login(PINS[role]);
      if (r.status !== 200) throw new Error(`${role} login: ${JSON.stringify(r.json)}`);
      clients[role] = c;
    }
  });
  beforeEach(() => freshLimits());

  for (const spec of ROUTES.filter((r) => r.auth !== "public")) {
    it(`${spec.method} ${spec.path} refuses a caller without ${spec.auth === "session" ? "a session" : "a device"}`, async () => {
      const h = await handlerFor(spec);
      const r = await new TestClient().call(h, spec.path, {
        method: spec.method,
        ...(spec.method === "GET" ? {} : { body: {} }),
      });
      expect(r.status).toBe(401);
      expect(["unauthenticated", "device_unknown"]).toContain(r.json.error.code);
    });
  }

  for (const spec of ROUTES.filter((r) => r.auth === "session")) {
    for (const role of ROLES) {
      const allowed =
        !spec.permission || checkPermission(DEFAULT_MATRIX, role, spec.permission) !== "deny";
      it(`${spec.method} ${spec.path} × ${role}: ${allowed ? "reachable" : "forbidden"}`, async () => {
        const h = await handlerFor(spec);
        const r = await clients[role].call(h, spec.path, {
          method: spec.method,
          ...(spec.method === "GET" ? {} : { body: {} }),
        });
        if (allowed) {
          expect(r.status, JSON.stringify(r.json)).not.toBe(401);
          expect(r.json.error?.code).not.toBe("forbidden");
        } else {
          expect(r.status).toBe(403);
        }
        // Logout ends the session; log back in for the next route.
        if (spec.path === "/api/auth/logout") await clients[role].login(PINS[role]);
      });
    }
  }

  it("POST /api/devices/approve: only roles with device.approve can pair a device", async () => {
    const results: Partial<Record<Role, number>> = {};
    for (const role of ROLES) {
      const c = new TestClient();
      await c.call(
        await handlerFor(ROUTES.find((r) => r.path === "/api/devices/register")!),
        "/api/devices/register",
        {
          body: { outletId: SEED_OUTLET_ID, name: `Approver ${role}`, kind: "tablet" },
        },
      );
      const r = await c.call(
        await handlerFor(ROUTES.find((r) => r.path === "/api/devices/approve")!),
        "/api/devices/approve",
        {
          body: { pin: PINS[role] },
        },
      );
      results[role] = r.status;
    }
    const expected = Object.fromEntries(
      ROLES.map((role) => [role, canApprove(DEFAULT_MATRIX, role, "device.approve") ? 200 : 401]),
    );
    expect(results).toEqual(expected);
  });

  it("POST /api/approvals: for every permission needing approval, exactly the allowed approver roles can grant it", async () => {
    const approve = await handlerFor(ROUTES.find((r) => r.path === "/api/approvals")!);
    const failures: string[] = [];
    for (const requester of ["cashier", "waiter"] as const) {
      const needing = PERMISSIONS.filter(
        (p) => checkPermission(DEFAULT_MATRIX, requester, p) === "approval",
      );
      expect(needing.length).toBeGreaterThan(0);
      for (const permission of needing) {
        for (const approver of ROLES) {
          const r = await clients[requester].call(approve, "/api/approvals", {
            body: {
              permission,
              subjectType: "matrix",
              subjectId: null,
              payload: { permission, approver },
              reasonCode: "Matrix test",
              pin: PINS[approver],
            },
          });
          // A PIN that can't approve is answered like a wrong PIN (no "whose PIN" oracle).
          const want =
            approver !== requester && canApprove(DEFAULT_MATRIX, approver, permission) ? 201 : 401;
          if (r.status !== want)
            failures.push(`${requester} ${permission} by ${approver}: ${r.status} (want ${want})`);
          // Refusals count towards the device lockout; this test is about roles, not lockout.
          await resetLockout(clients[requester]);
          freshLimits();
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
