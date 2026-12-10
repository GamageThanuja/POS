import type { AdminQrPage } from "@pos/contracts/qr";
import { SEED_OUTLET_ID, SEED_TENANT_ID } from "@pos/db/seed-data";
import { verifyTableToken } from "@pos/security/qr";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as loginRoute } from "@/app/api/admin/auth/login/route";
import { POST as logoutRoute } from "@/app/api/admin/auth/logout/route";
import { GET as sessionRoute } from "@/app/api/admin/auth/session/route";
import { GET as qrRoute, POST as qrSettingsRoute } from "@/app/api/admin/qr/route";
import { POST as tableRoute } from "@/app/api/admin/qr/tables/[id]/route";
import { POST as rotateRoute } from "@/app/api/admin/qr/tables/[id]/rotate/route";
import { freshLimits, TestClient } from "../../../../test/client";
import { getSetting } from "../settings";
import { inTenant } from "../tenant";

/**
 * Back office (docs/plans/P2-QR.md §4; decision B1): email + password login with
 * lockout, its own session and CSRF, and the table QR cards.
 */
const enabled = !!process.env.TEST_DATABASE_URL;
const OWNER = { email: "owner@beachpark.test", password: "owner-dev-pass" };
const MANAGER = { email: "manager@beachpark.test", password: "manager-dev-pass" };
const SECRET = "ab".repeat(32);

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

async function loggedIn(who = OWNER) {
  const c = new TestClient();
  const r = await c.call(loginRoute, "/api/admin/auth/login", { body: who });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  c.csrf = r.json.csrfToken;
  return c;
}

describe.skipIf(!enabled)("back office login and QR cards (integration)", () => {
  beforeEach(() => freshLimits());

  it("logs in by email and password; a wrong password is refused without saying why", async () => {
    const c = new TestClient();
    const wrong = await c.call(loginRoute, "/api/admin/auth/login", {
      body: { ...OWNER, password: "not-the-password" },
    });
    expect(wrong.status).toBe(401);
    const unknown = await c.call(loginRoute, "/api/admin/auth/login", {
      body: { email: "nobody@beachpark.test", password: "whatever-pass" },
    });
    expect(unknown.status).toBe(401);
    expect(unknown.json.error.message).toBe(wrong.json.error.message);

    const ok = await c.call(loginRoute, "/api/admin/auth/login", {
      body: { ...OWNER, email: "OWNER@beachpark.test" },
    });
    expect(ok.status).toBe(200);
    expect(ok.json.user).toMatchObject({ name: "Ruwan Fernando", role: "owner" });
    expect(ok.setCookies.join()).toMatch(/bo_session=.*HttpOnly.*Secure.*SameSite=Strict/);
    const s = await c.call(sessionRoute, "/api/admin/auth/session");
    expect(s.status).toBe(200);
    const [audit] = await q<{ n: number }>(
      sql`select count(*)::int as n from audit_log where action = 'auth.bo_login'`,
    );
    expect(audit!.n).toBeGreaterThan(0);
  });

  it("locks the login for 15 minutes after 5 wrong passwords", async () => {
    const c = new TestClient();
    for (let i = 0; i < 4; i++)
      expect(
        (
          await c.call(loginRoute, "/api/admin/auth/login", {
            body: { ...MANAGER, password: "wrong-password" },
          })
        ).status,
      ).toBe(401);
    const fifth = await c.call(loginRoute, "/api/admin/auth/login", {
      body: { ...MANAGER, password: "wrong-password" },
    });
    expect(fifth.status).toBe(423);
    const right = await c.call(loginRoute, "/api/admin/auth/login", { body: MANAGER });
    expect(right.status).toBe(423);
    await q(sql`update users set password_locked_until = null where email = ${MANAGER.email}`);
    expect((await c.call(loginRoute, "/api/admin/auth/login", { body: MANAGER })).status).toBe(200);
  });

  it("staff without a back-office login can't get in", async () => {
    const c = new TestClient();
    // A POS PIN is not a password, and a cashier has no email.
    const r = await c.call(loginRoute, "/api/admin/auth/login", {
      body: { email: "cashier@beachpark.test", password: "3333" },
    });
    expect(r.status).toBe(401);
  });

  it("refuses changes without the CSRF token, and ends the session at logout", async () => {
    const c = await loggedIn();
    const csrf = c.csrf;
    c.csrf = undefined;
    const r = await c.call(qrSettingsRoute, "/api/admin/qr", {
      body: { qrOrdering: true, approveEveryRound: false },
    });
    expect(r.status).toBe(403);
    c.csrf = csrf;
    expect((await c.call(logoutRoute, "/api/admin/auth/logout", { body: {} })).status).toBe(200);
    expect((await c.call(sessionRoute, "/api/admin/auth/session")).status).toBe(401);
  });

  it("lists a signed QR for every table and turns QR ordering on (FR-QR-01)", async () => {
    const c = await loggedIn(MANAGER);
    const page = (await c.call(qrRoute, "/api/admin/qr")).json as AdminQrPage;
    expect(page.outletName).toBe("Beach Park");
    const [count] = await q<{ n: number }>(sql`
      select count(*)::int as n from dining_tables where outlet_id = ${SEED_OUTLET_ID} and archived_at is null`);
    expect(page.tables).toHaveLength(count!.n);
    const t = page.tables[0]!;
    expect(t.url).toMatch(/^http:\/\/pos\.test\/g\/t\/[A-Za-z0-9_-]+$/);
    expect(t.svg).toMatch(/^<svg/);
    expect(verifyTableToken(SECRET, t.url.split("/").pop()!)).toEqual({
      tableId: t.id,
      version: 1,
    });

    const on = await c.call(qrSettingsRoute, "/api/admin/qr", {
      body: { qrOrdering: true, approveEveryRound: true },
    });
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    const after = await inTenant(SEED_TENANT_ID, async (tx) => ({
      features: await getSetting(tx, SEED_OUTLET_ID, "features"),
      qr: await getSetting(tx, SEED_OUTLET_ID, "qr"),
    }));
    expect(after.features?.qrOrdering).toBe(true);
    expect(after.features?.loyalty).toBe(false);
    expect(after.qr).toEqual({ approveEveryRound: true });
    await c.call(qrSettingsRoute, "/api/admin/qr", {
      body: { qrOrdering: false, approveEveryRound: false },
    });
  });

  it("rotates one table's QR (the old card stops working) and turns a table's QR off", async () => {
    const c = await loggedIn();
    const before = ((await c.call(qrRoute, "/api/admin/qr")).json as AdminQrPage).tables[1]!;
    const r = await c.call(rotateRoute, "", { params: { id: before.id }, body: {} });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const after = ((await c.call(qrRoute, "/api/admin/qr")).json as AdminQrPage).tables.find(
      (t) => t.id === before.id,
    )!;
    expect(after.url).not.toBe(before.url);
    expect(verifyTableToken(SECRET, after.url.split("/").pop()!)?.version).toBe(2);

    const off = await c.call(tableRoute, "", {
      params: { id: before.id },
      body: { qrEnabled: false },
    });
    expect(off.status).toBe(200);
    const [row] = await q<{ qr_enabled: boolean }>(
      sql`select qr_enabled from dining_tables where id = ${before.id}`,
    );
    expect(row!.qr_enabled).toBe(false);
    await c.call(tableRoute, "", { params: { id: before.id }, body: { qrEnabled: true } });
    const [audit] = await q<{ n: number }>(sql`
      select count(*)::int as n from audit_log
      where entity_id = ${before.id} and action in ('table.qr_rotated', 'table.qr_changed')`);
    expect(audit!.n).toBe(3);
  });
});
