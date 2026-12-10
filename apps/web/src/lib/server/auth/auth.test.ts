import { SEED_OUTLET_ID, SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { freshLimits, routes, TestClient } from "../../../../test/client";
import { inTenant } from "../tenant";
import { deviceFromToken } from "./device";
import { authorize } from "./permissions";
import { sessionFromTokens } from "./session";

/**
 * Integration tests for M2 auth (docs/plans/M2.md §4): route handlers called
 * with real Requests against the seeded web test database.
 */
const enabled = !!process.env.TEST_DATABASE_URL;

const MANAGER = "2222";
const CASHIER = "3333";
const WAITER = "4444";
const KITCHEN = "5555";

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

async function auditActions(deviceId: string): Promise<string[]> {
  const rows = await q<{ action: string }>(
    sql`select action from audit_log where device_id = ${deviceId} order by at, id`,
  );
  return rows.map((r) => r.action);
}

async function deviceId(c: TestClient): Promise<string> {
  const d = await deviceFromToken(c.deviceToken);
  if (!d) throw new Error("no device");
  return d.id;
}

describe.skipIf(!enabled)("M2 auth (integration)", () => {
  beforeEach(() => freshLimits());

  describe("device enrolment (POS1: no pairing; docs/plans/POS1.md §1)", () => {
    it("enrols a browser as an active terminal on the first counter, once", async () => {
      const c = new TestClient();
      const r = await c.call(routes.enrol, "/api/devices/enrol", { body: {} });
      expect(r.status).toBe(201);
      expect(r.json).toMatchObject({
        device: { name: expect.stringMatching(/^Terminal \d+$/), kind: "terminal" },
        outlet: { id: SEED_OUTLET_ID },
      });
      expect(r.setCookies[0]).toMatch(
        /^pos_device=.+; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=/,
      );
      const d = await deviceFromToken(c.deviceToken);
      const [first] = await q<{ id: string }>(
        sql`select id from registers where outlet_id = ${SEED_OUTLET_ID} order by code limit 1`,
      );
      expect(d).toMatchObject({ status: "active", kind: "terminal", registerId: first!.id });

      // An enrolled browser keeps its device.
      const again = await c.call(routes.enrol, "/api/devices/enrol", { body: {} });
      expect(again.status).toBe(200);
      expect(again.json.device.id).toBe(d!.id);
      expect(await auditActions(d!.id)).toEqual(["device.enrolled"]);

      // Straight to the PIN: no approval step.
      expect((await c.login(CASHIER)).status).toBe(200);
    });

    it("rate-limits new devices per client address, so a dropped cookie can't reset the lockout", async () => {
      const ip = "10.9.9.9";
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const c = new TestClient();
        c.ip = ip;
        statuses.push((await c.call(routes.enrol, "/api/devices/enrol", { body: {} })).status);
      }
      expect(statuses.slice(0, 10).every((x) => x === 201)).toBe(true);
      expect(statuses[10]).toBe(429);
    });

    it("must come from the POS's own origin", async () => {
      const r = await new TestClient().call(routes.enrol, "/api/devices/enrol", {
        body: {},
        headers: { origin: "https://evil.example" },
      });
      expect(r.status).toBe(403);
    });
  });

  describe("PIN login, sessions and lockout (FR-USR-01, -02, NFR-06)", () => {
    it("refuses a browser that has not enrolled", async () => {
      const r = await new TestClient().login(CASHIER);
      expect(r.status).toBe(401);
      expect(r.json.error.code).toBe("device_unknown");
    });

    it("logs in with a PIN and opens a session bound to the device", async () => {
      const c = new TestClient();
      await c.enrol();
      const r = await c.login(CASHIER);
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({
        user: { name: "Kasun Jayawardena", role: "cashier" },
        idleLockSeconds: 900,
      });
      expect(r.setCookies[0]).toMatch(
        /^pos_session=.+; Path=\/; HttpOnly; Secure; SameSite=Strict$/,
      );

      const s = await c.call(routes.session, "/api/auth/session");
      expect(s.status).toBe(200);
      expect(s.json).toMatchObject({
        user: { role: "cashier" },
        device: { kind: "terminal" },
        csrfToken: c.csrf,
      });

      // The same session cookie presented by another device is refused.
      const thief = new TestClient();
      await thief.enrol();
      await thief.setKind("tablet");
      thief.cookies.set("pos_session", c.sessionToken!);
      expect((await thief.call(routes.session, "/api/auth/session")).status).toBe(401);

      const actions = await auditActions(await deviceId(c));
      expect(actions).toContain("auth.login");
      // The audit trail never holds PINs or tokens.
      const rows = await q<{ after: unknown }>(
        sql`select after from audit_log where device_id = ${await deviceId(c)}`,
      );
      expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${CASHIER}|${c.sessionToken}`));
    });

    it("locks the device after 5 wrong PINs, refuses even the right PIN, then unlocks", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      const left: number[] = [];
      for (let i = 0; i < 4; i++) left.push((await c.login("0000")).json.error.attemptsLeft);
      expect(left).toEqual([4, 3, 2, 1]);
      const fifth = await c.login("0000");
      expect(fifth.status).toBe(423);
      expect(fifth.json.error.code).toBe("locked");
      expect(new Date(fifth.json.error.lockedUntil).getTime()).toBeGreaterThan(
        Date.now() + 290_000,
      );

      const right = await c.login(WAITER);
      expect(right.status).toBe(423);

      const id = await deviceId(c);
      expect(await auditActions(id)).toEqual(
        expect.arrayContaining(["auth.login_failed", "auth.lockout"]),
      );
      await q(sql`update devices set locked_until = now() - interval '1 second' where id = ${id}`);
      expect((await c.login(WAITER)).status).toBe(200);
      const [dev] = await q<{ failed_pin_attempts: number }>(
        sql`select failed_pin_attempts from devices where id = ${id}`,
      );
      expect(dev!.failed_pin_attempts).toBe(0);
    });

    it("one person per device: a new login ends the previous session", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      await c.login(WAITER);
      const first = c.sessionToken!;
      await c.login("4545");
      const old = new TestClient();
      old.cookies = new Map(c.cookies);
      old.cookies.set("pos_session", first);
      expect((await old.call(routes.session, "/api/auth/session")).status).toBe(401);
      expect((await c.call(routes.session, "/api/auth/session")).json.user.name).toBe(
        "Tharindu Rathnayake",
      );
    });

    it("logout needs the CSRF token and a same-origin JSON request", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("phone");
      await c.login(WAITER);
      const csrf = c.csrf;
      c.csrf = undefined;
      expect((await c.call(routes.logout, "/api/auth/logout", { body: {} })).status).toBe(403);
      c.csrf = "x".repeat(43);
      expect((await c.call(routes.logout, "/api/auth/logout", { body: {} })).status).toBe(403);
      c.csrf = csrf;
      expect(
        (await c.call(routes.logout, "/api/auth/logout", { body: {}, noOrigin: true })).status,
      ).toBe(403);
      expect(
        (
          await c.call(routes.logout, "/api/auth/logout", {
            body: {},
            headers: { origin: "https://evil.example" },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await c.call(routes.logout, "/api/auth/logout", {
            body: {},
            headers: { "content-type": "text/plain" },
          })
        ).status,
      ).toBe(415);
      const r = await c.call(routes.logout, "/api/auth/logout", { body: { reason: "idle" } });
      expect(r.status).toBe(200);
      expect(c.sessionToken).toBeUndefined();
      const [a] = await q<{ after: { reason: string } }>(
        sql`select after from audit_log where device_id = ${await deviceId(c)} and action = 'auth.logout'`,
      );
      expect(a!.after.reason).toBe("idle");
    });

    it("ends an idle session on the server, except for kitchen staff (owner 2026-12-11)", async () => {
      const tablet = new TestClient();
      await tablet.enrol();
      await tablet.setKind("tablet");
      await tablet.login(WAITER);
      const kds = new TestClient();
      await kds.enrol();
      await kds.setKind("kds");
      await kds.login(KITCHEN);
      // Since POS1 a browser enrols as a terminal; kitchen staff there go to /kds.
      const terminal = new TestClient();
      await terminal.enrol();
      expect((await terminal.login(KITCHEN)).json.idleLockSeconds).toBeNull();
      for (const c of [tablet, kds, terminal]) {
        await q(sql`update sessions set last_seen_at = now() - interval '20 minutes'
                    where device_id = ${await deviceId(c)} and revoked_at is null`);
      }
      expect((await tablet.call(routes.session, "/api/auth/session")).status).toBe(401);
      const k = await kds.call(routes.session, "/api/auth/session");
      expect(k.status).toBe(200);
      expect(k.json.idleLockSeconds).toBeNull();
      expect((await terminal.call(routes.session, "/api/auth/session")).status).toBe(200);
    });

    it("locks a POS after 15 minutes without a request, not before (owner 2026-12-11)", async () => {
      const c = new TestClient();
      await c.enrol();
      expect((await c.login(WAITER)).json.idleLockSeconds).toBe(900);
      await q(sql`update sessions set last_seen_at = now() - interval '14 minutes'
                  where device_id = ${await deviceId(c)} and revoked_at is null`);
      expect((await c.call(routes.session, "/api/auth/session")).status).toBe(200);
      await q(sql`update sessions set last_seen_at = now() - interval '17 minutes'
                  where device_id = ${await deviceId(c)} and revoked_at is null`);
      expect((await c.call(routes.session, "/api/auth/session")).status).toBe(401);
    });

    it("ends a session at its absolute expiry and when the device is revoked", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      await c.login(WAITER);
      const id = await deviceId(c);
      await q(
        sql`update sessions set expires_at = now() - interval '1 second' where device_id = ${id}`,
      );
      expect((await c.call(routes.session, "/api/auth/session")).status).toBe(401);

      await c.login(WAITER);
      await q(sql`update devices set status = 'revoked', revoked_at = now() where id = ${id}`);
      const r = await c.call(routes.session, "/api/auth/session");
      expect(r.status).toBe(401);
      expect((await c.login(WAITER)).json.error.code).toBe("device_unknown");
    });

    it("forces a new PIN when must_change_pin is set, and keeps PINs unique per outlet", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      await q(sql`update users set must_change_pin = true where name = 'Thanuja'`);
      const first = await c.login("3434");
      expect(first.status).toBe(409);
      expect(first.json.error.code).toBe("pin_change_required");

      const taken = await c.call(routes.login, "/api/auth/login", {
        body: { pin: "3434", newPin: WAITER },
      });
      expect(taken.status).toBe(409);
      expect(taken.json.error).toMatchObject({ code: "pin_taken", attemptsLeft: 4 });

      const same = await c.call(routes.login, "/api/auth/login", {
        body: { pin: "3434", newPin: "3434" },
      });
      expect(same.status).toBe(400);

      const ok = await c.call(routes.login, "/api/auth/login", {
        body: { pin: "3434", newPin: "3535" },
      });
      expect(ok.status).toBe(200);
      expect((await c.login("3434")).json.error.code).toBe("wrong_pin");
      expect((await c.login("3535")).status).toBe(200);
      expect(await auditActions(await deviceId(c))).toContain("auth.pin_changed");
    });
  });

  describe("manager approvals (FR-USR-05, -06; W6)", () => {
    const voidAction = (lineId: string) => ({
      permission: "order.void_line",
      subjectType: "order_line",
      subjectId: lineId,
      payload: { quantity: "1.000", made: false },
      context: {},
      reasonCode: "Customer changed mind",
    });
    const LINE = "019af000-0000-7000-8000-0000000a0001";

    async function waiterSession() {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      await c.login(WAITER);
      const s = await sessionFromTokens({ session: c.sessionToken, device: c.deviceToken });
      return { c, s };
    }

    /** Runs the action's authorization the way a route will (M3+). */
    const act = (
      c: TestClient,
      s: Awaited<ReturnType<typeof sessionFromTokens>>,
      token: string | undefined,
      payload: unknown = { quantity: "1.000", made: false },
      subjectId = LINE,
    ) =>
      inTenant(s.tenantId, (tx) =>
        authorize(
          tx,
          s,
          new Request("http://pos.test/x", { headers: token ? c.withApproval(token) : {} }),
          {
            permission: "order.void_line",
            subjectType: "order_line",
            subjectId,
            context: {},
            payload,
          },
        ),
      );

    it("asks for approval, grants a token to a manager PIN, and the token works exactly once", async () => {
      const { c, s } = await waiterSession();
      await expect(act(c, s, undefined)).rejects.toMatchObject({
        code: "approval_required",
        extra: { permission: "order.void_line" },
      });

      const grant = await c.approve({ ...voidAction(LINE), pin: MANAGER });
      expect(grant.status).toBe(201);
      expect(grant.json.approver.name).toBe("Kamal Perera");

      // Bound to the exact action: another line or quantity is refused and doesn't use the token.
      await expect(
        act(c, s, grant.json.approvalToken, { quantity: "2.000", made: false }),
      ).rejects.toMatchObject({ code: "approval_invalid" });
      await expect(
        act(c, s, grant.json.approvalToken, undefined, "019af000-0000-7000-8000-0000000a0002"),
      ).rejects.toMatchObject({ code: "approval_invalid" });

      const ok = await act(c, s, grant.json.approvalToken);
      expect(ok.approverId).toBe(grant.json.approver.id);
      await expect(act(c, s, grant.json.approvalToken)).rejects.toMatchObject({
        code: "approval_invalid",
      });

      const [row] = await q<{ status: string; reason_code: string; requested_by: string }>(
        sql`select status, reason_code, requested_by from approvals where approved_by = ${grant.json.approver.id} order by created_at desc limit 1`,
      );
      expect(row).toMatchObject({
        status: "used",
        reason_code: "Customer changed mind",
        requested_by: s.user.id,
      });
      expect(await auditActions(s.device.id)).toContain("approval.granted");
    });

    it("a token can't be used by another user, on another device, or after it expires", async () => {
      const { c, s } = await waiterSession();
      const grant = await c.approve({ ...voidAction(LINE), pin: MANAGER });
      const other = new TestClient();
      await other.enrol();
      await other.setKind("tablet");
      await other.login("4545");
      const s2 = await sessionFromTokens({
        session: other.sessionToken,
        device: other.deviceToken,
      });
      await expect(act(other, s2, grant.json.approvalToken)).rejects.toMatchObject({
        code: "approval_invalid",
      });

      await q(
        sql`update approvals set expires_at = now() - interval '1 second' where requested_by = ${s.user.id} and status = 'approved'`,
      );
      await expect(act(c, s, grant.json.approvalToken)).rejects.toMatchObject({
        code: "approval_invalid",
      });
    });

    it("the approver must be allowed within their own limits; wrong PINs count towards the lockout", async () => {
      const { c } = await waiterSession();
      const discount = {
        permission: "order.discount",
        subjectType: "order",
        subjectId: null,
        payload: { kind: "percent", value: "20" },
        context: { percent: "20" },
        reasonCode: "Regular customer",
      };
      // Cashier may discount up to 10%, so can't approve 20%.
      const cashier = await c.approve({ ...discount, pin: CASHIER });
      expect(cashier.status).toBe(401);
      expect(cashier.json.error.code).toBe("wrong_pin");
      expect(cashier.json.error.message).not.toMatch(/Kasun/);
      expect((await c.approve({ ...discount, pin: MANAGER })).status).toBe(201);

      const wrong = await c.approve({ ...discount, pin: "1357" });
      expect(wrong.json.error.code).toBe("wrong_pin");
      expect(await auditActions(await deviceId(c))).toEqual(
        expect.arrayContaining(["approval.refused"]),
      );
    });

    it("refuses approvals that aren't needed, aren't allowed or aren't known", async () => {
      const { c } = await waiterSession();
      const base = {
        subjectType: "order",
        subjectId: null,
        payload: {},
        reasonCode: "x",
        pin: MANAGER,
      };
      expect((await c.approve({ ...base, permission: "order.take" })).status).toBe(409);
      expect((await c.approve({ ...base, permission: "payment.take" })).status).toBe(403);
      expect((await c.approve({ ...base, permission: "order.fly" })).status).toBe(400);
      c.csrf = undefined;
      expect((await c.approve({ ...base, permission: "order.void_line" })).status).toBe(403);
    });
  });

  describe("review fixes (docs/plans/M2.md, Review)", () => {
    it("#1 a correct PIN doesn't wipe earlier failures, and your own PIN as approver counts as wrong", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      for (let i = 0; i < 3; i++) await c.login("0000");
      expect((await c.login(WAITER)).status).toBe(200); // granted: refunds only its own attempt
      const fourth = await c.login("0000");
      expect(fourth.json.error.attemptsLeft).toBe(1);

      // Requester typing their own PIN into W6: refused like a wrong PIN, and it locks.
      await c.login(WAITER);
      const own = await c.approve({
        permission: "order.void_line",
        subjectType: "order_line",
        subjectId: null,
        payload: {},
        reasonCode: "x",
        pin: WAITER,
      });
      expect(own.status).toBe(423);
      expect((await c.login(WAITER)).status).toBe(423);
    });

    it("#3 parallel wrong PINs can't get past the lockout", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      const results = await Promise.all(
        Array.from({ length: 9 }, (_, i) => c.login(String(7000 + i))),
      );
      const wrong = results.filter((r) => r.status === 401).length;
      expect(wrong).toBeLessThanOrEqual(4);
      expect(results.filter((r) => r.status === 423).length).toBeGreaterThanOrEqual(5);
      expect((await c.login(WAITER)).status).toBe(423);
    });

    it("#5 only kitchen staff skip the idle lock, also on a kitchen screen", async () => {
      const kds = new TestClient();
      await kds.enrol();
      await kds.setKind("kds");
      expect((await kds.login(MANAGER)).json.idleLockSeconds).toBe(900);
      await q(sql`update sessions set last_seen_at = now() - interval '20 minutes'
                  where device_id = ${await deviceId(kds)} and revoked_at is null`);
      expect((await kds.call(routes.session, "/api/auth/session")).status).toBe(401);
      const actions = await auditActions(await deviceId(kds));
      expect(actions).toContain("auth.logout"); // #9: the server-side idle end is audited
    });

    it("#6 two logins at once leave exactly one open session on the device", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      const twin = new TestClient();
      twin.cookies = new Map(c.cookies);
      await Promise.all([c.login(WAITER), twin.login("4545")]);
      const [open] = await q<{ n: number }>(sql`
        select count(*)::int as n from sessions where device_id = ${await deviceId(c)} and revoked_at is null`);
      expect(open!.n).toBe(1);
    });

    it("#8 mutations must come from APP_URL's origin, not merely the request's own host", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      const r = await c.call(routes.login, "/api/auth/login", {
        body: { pin: WAITER },
        headers: { host: "evil.lan", origin: "http://evil.lan" },
      });
      expect(r.status).toBe(403);
    });

    it("#9 login and replaced sessions are audited with the session id", async () => {
      const c = new TestClient();
      await c.enrol();
      await c.setKind("tablet");
      await c.login(WAITER);
      await c.login("4545");
      const rows = await q<{
        action: string;
        entity_id: string | null;
        after: { reason?: string } | null;
      }>(sql`
        select action, entity_id, after from audit_log
        where device_id = ${await deviceId(c)} and action in ('auth.login', 'auth.logout') order by at, id`);
      expect(rows.map((r) => r.action)).toEqual(["auth.login", "auth.logout", "auth.login"]);
      expect(rows.every((r) => r.entity_id)).toBe(true);
      expect(rows[1]!.after?.reason).toBe("replaced");
    });
  });
});
