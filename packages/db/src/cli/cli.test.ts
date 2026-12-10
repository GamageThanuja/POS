import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyPin } from "@pos/security/pin";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "../client";
import * as s from "../schema";
import { SEED_OUTLET_ID, SEED_TENANT_ID } from "../seeds/data";
import { resetTestDatabase, TEST_PEPPER } from "../testing/database";
import { authenticate, CliError, inTenant, type Actor, type CliContext } from "./context";
import {
  applyImport,
  checkImport,
  formatPlan,
  readRows,
  safeCell,
  writeErrorReport,
  writeTemplate,
} from "./menu";
import { listDevices, revokeDevice } from "./devices";
import { addUser, deactivateUser, listUsers, resetPin } from "./users";

/** CLI commands against the seeded test database (prompt §5.6). */
const adminUrl = process.env.TEST_DATABASE_URL;
const options = { matchExisting: true, createCategories: true, deactivateMissing: false };

describe.skipIf(!adminUrl)("pnpm cli (integration)", () => {
  let handle: DbHandle;
  let ctx: CliContext;
  let manager: Actor;
  let dir: string;

  const withPin = (pin: string): CliContext => ({ ...ctx, env: { ...ctx.env, POS_CLI_PIN: pin } });

  beforeAll(async () => {
    const { ownerUrl } = await resetTestDatabase(adminUrl!);
    handle = createDb(ownerUrl, { max: 2 });
    ctx = {
      env: {
        NODE_ENV: "test",
        LOG_LEVEL: "info",
        ADMIN_DATABASE_URL: adminUrl!,
        MIGRATION_DATABASE_URL: ownerUrl,
        DB_OWNER_PASSWORD: "x",
        DB_APP_PASSWORD: "x",
        DB_GUEST_PASSWORD: "x",
        PIN_PEPPER: TEST_PEPPER,
      },
      db: handle.db,
      tenantId: SEED_TENANT_ID,
      outletId: SEED_OUTLET_ID,
      outletName: "Beach Park",
      close: async () => {},
    };
    manager = await authenticate(withPin("2222"), "Kamal Perera");
    dir = mkdtempSync(join(tmpdir(), "pos-cli-"));
  });

  afterAll(async () => {
    await handle?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const audits = (action: string) =>
    inTenant(ctx, (tx) => tx.select().from(s.auditLog).where(eq(s.auditLog.action, action)));

  describe("authenticate", () => {
    it("accepts an active manager or owner with the right PIN", async () => {
      expect(manager).toMatchObject({ name: "Kamal Perera", role: "manager" });
      expect((await authenticate(withPin("1111"), "Ruwan Fernando")).role).toBe("owner");
    });

    it.each([
      ["Kamal Perera", "9999"],
      ["Kasun Jayawardena", "3333"],
      ["Nobody", "2222"],
      ["Dilini Wickrama", "4646"],
    ])("refuses %s with PIN %s", async (name, pin) => {
      await expect(authenticate(withPin(pin), name)).rejects.toThrow(/Not authorised/);
    });

    it("needs --by", async () => {
      await expect(authenticate(ctx, undefined)).rejects.toThrow(/--by/);
    });
  });

  describe("menu import (W16)", () => {
    const csv = (name: string, body: string) => {
      const file = join(dir, name);
      writeFileSync(file, body);
      return file;
    };

    it("round-trips the template through .xlsx and .csv", async () => {
      for (const ext of ["xlsx", "csv"]) {
        const file = join(dir, `template.${ext}`);
        await writeTemplate(file);
        expect(await readRows(file)).toEqual([
          expect.objectContaining({
            Code: "KT01",
            Name: "Chicken Kottu",
            Category: "Rice & Kottu",
            Price: "1200.00",
            Station: "Food stall",
          }),
        ]);
      }
    });

    it("rejects unsupported files and missing columns", async () => {
      await expect(readRows(csv("menu.txt", "x"))).rejects.toThrow(/xlsx or .csv/);
      await expect(readRows(csv("bad.csv", "Code,Name\nA,B\n"))).rejects.toThrow(
        /Missing column "Category"/,
      );
    });

    it("checks without saving, then imports only the valid rows with an audit trail", async () => {
      const rows = await readRows(
        csv(
          "w16.csv",
          [
            "Code,Name,Category,Price,Station,Add-on groups",
            'KT06,Dolphin Kottu,Rice & Kottu,"1,750.00",Food stall,"Size, Extras"',
            'KT01,Chicken Kottu,Rice & Kottu,"1,250.00",Food stall,',
            "DS07,Caramel Pudding,Desert,550.00,Food stall,",
            "BR20,Arrack Sour,Bar,,Bar,",
            "SB01,Brunch Plate,Brunch,900.00,Food stall,",
          ].join("\n"),
        ),
      );
      const check = await checkImport(ctx, rows, options);
      expect(check.summary).toMatchObject({ errors: 2, valid: 3 });
      expect(formatPlan(check, "problems")).toContain("did you mean Desserts?");
      const price = () =>
        inTenant(ctx, (tx) =>
          tx
            .select({ p: s.menuItems.priceMinor })
            .from(s.menuItems)
            .where(eq(s.menuItems.code, "KT01")),
        );
      expect((await price())[0]!.p).toBe(120_000n);

      const errorsFile = join(dir, "errors.csv");
      await writeErrorReport(errorsFile, check.rows);
      expect((await readRows(errorsFile)).map((r) => r.Code)).toEqual(["DS07", "BR20"]);
      expect(safeCell('=HYPERLINK("x")')).toBe('\'=HYPERLINK("x")');
      expect(safeCell("@SUM(A1)")).toBe("'@SUM(A1)");
      expect(safeCell("Kottu")).toBe("Kottu");

      await applyImport(ctx, manager, rows, options);
      expect((await price())[0]!.p).toBe(125_000n);
      const dolphin = await inTenant(ctx, (tx) =>
        tx.execute(sql`select i.price_minor::text p, count(g.group_id)::int addons, a.sold_out
                       from menu_items i left join menu_item_addon_groups g on g.item_id = i.id
                       join item_availability a on a.item_id = i.id
                       where i.code = 'KT06' group by i.price_minor, a.sold_out`),
      );
      expect(dolphin[0]).toEqual({ p: "175000", addons: 2, sold_out: false });
      const brunch = await inTenant(ctx, (tx) =>
        tx.select().from(s.menuCategories).where(eq(s.menuCategories.name, "Brunch")),
      );
      expect(brunch).toHaveLength(1);
      expect(await audits("menu.item.update")).toHaveLength(1);
      expect(await audits("menu.item.create")).toHaveLength(2);
      expect(await audits("menu.category.create")).toHaveLength(1);

      // Re-importing the same file changes nothing.
      const again = await checkImport(ctx, rows, options);
      expect(again.summary).toMatchObject({ new: 0, unchanged: 3 });
    });

    it("can deactivate items missing from the file", async () => {
      const rows = await readRows(
        csv(
          "one.csv",
          "Code,Name,Category,Price,Station\nKT01,Chicken Kottu,Rice & Kottu,1250,Food stall\n",
        ),
      );
      const plan = await applyImport(ctx, manager, rows, { ...options, deactivateMissing: true });
      expect(plan.toDeactivate.length).toBeGreaterThan(60);
      const active = await inTenant(ctx, (tx) =>
        tx.select({ code: s.menuItems.code }).from(s.menuItems).where(eq(s.menuItems.active, true)),
      );
      expect(active.map((r) => r.code)).toEqual(["KT01"]);
    });
  });

  describe("staff", () => {
    it("adds a user with a unique auto-generated PIN that must be changed", async () => {
      const { pin } = await addUser(ctx, manager, {
        name: "Tharushi",
        role: "waiter",
        mobile: "0770000000",
      });
      expect(pin).toMatch(/^\d{4}$/);
      const [u] = await inTenant(ctx, (tx) =>
        tx.select().from(s.users).where(eq(s.users.name, "Tharushi")),
      );
      expect(u!.mustChangePin).toBe(true);
      expect(await verifyPin(u!.pinHash, pin)).toBe(true);
      expect((await listUsers(ctx)).find((x) => x.name === "Tharushi")).toMatchObject({
        role: "waiter",
        status: "active",
      });
      const [log] = await audits("user.create");
      expect(JSON.stringify(log)).not.toContain(pin);
    });

    it("enforces names, roles, unique PINs and owner-only owner creation", async () => {
      await expect(addUser(ctx, manager, { name: "Tharushi", role: "waiter" })).rejects.toThrow(
        /already exists/,
      );
      await expect(addUser(ctx, manager, { name: "X", role: "chef" })).rejects.toThrow(
        /Role must be/,
      );
      await expect(addUser(ctx, manager, { name: " ", role: "waiter" })).rejects.toThrow(
        /Name is required/,
      );
      await expect(addUser(ctx, manager, { name: "Y", role: "owner" })).rejects.toThrow(
        /Only the owner/,
      );
      await expect(
        addUser(ctx, manager, { name: "Z", role: "waiter", pin: "4444" }),
      ).rejects.toThrow(/already used/);
      await expect(addUser(ctx, manager, { name: "Z", role: "waiter", pin: "12" })).rejects.toThrow(
        /4 digits/,
      );
      // Owner 2026-12-10: exactly 4 digits.
      await expect(
        addUser(ctx, manager, { name: "Six", role: "kitchen", pin: "123456" }),
      ).rejects.toThrow(/4 digits/);
      expect(
        (await addUser(ctx, manager, { name: "Four", role: "kitchen", pin: "7391" })).pin,
      ).toBe("7391");
    });

    it("managers cannot take over owner or manager accounts (review M1 #2)", async () => {
      await expect(resetPin(ctx, manager, "Ruwan Fernando")).rejects.toThrow(/Only the owner/);
      await expect(deactivateUser(ctx, manager, "Ruwan Fernando")).rejects.toThrow(
        /Only the owner/,
      );
      const owner = await authenticate(withPin("1111"), "Ruwan Fernando");
      const { pin } = await resetPin(ctx, owner, "Kamal Perera");
      expect(pin).toMatch(/^\d{4}$/);
      manager = await authenticate(withPin(pin), "Kamal Perera");
    });

    it("records failed CLI logins in the audit log", async () => {
      const before = (await audits("cli.auth_failed")).length;
      await expect(authenticate(withPin("0000"), "Kamal Perera")).rejects.toThrow(/Not authorised/);
      expect((await audits("cli.auth_failed")).length).toBe(before + 1);
    });

    it("resets a PIN and revokes sessions; deactivates leavers but keeps history", async () => {
      const { pin } = await resetPin(ctx, manager, "Tharushi");
      const [u] = await inTenant(ctx, (tx) =>
        tx.select().from(s.users).where(eq(s.users.name, "Tharushi")),
      );
      expect(await verifyPin(u!.pinHash, pin)).toBe(true);
      // One from the owner resetting the manager above, one here.
      expect(await audits("user.pin_reset")).toHaveLength(2);

      await deactivateUser(ctx, manager, "Tharushi");
      const [after] = await inTenant(ctx, (tx) =>
        tx.select().from(s.users).where(eq(s.users.name, "Tharushi")),
      );
      expect(after).toMatchObject({ status: "inactive" });
      expect(after!.deactivatedAt).toBeInstanceOf(Date);
      await expect(deactivateUser(ctx, manager, "Tharushi")).rejects.toThrow(/already inactive/);
      await expect(deactivateUser(ctx, manager, "Kamal Perera")).rejects.toThrow(/yourself/);
      await expect(resetPin(ctx, manager, "Nobody")).rejects.toThrow(/No user named/);
      await expect(resetPin(ctx, manager, "Six", "1111")).rejects.toBeInstanceOf(CliError);
    });
  });

  describe("devices", () => {
    it("lists devices and revokes one by name, ending its sessions, with an audit row", async () => {
      const ids = await inTenant(ctx, async (tx) => {
        const [reg] = await tx.select().from(s.registers).limit(1);
        const [user] = await tx.select().from(s.users).limit(1);
        const [a, b] = await tx
          .insert(s.devices)
          .values([
            {
              tenantId: SEED_TENANT_ID,
              outletId: SEED_OUTLET_ID,
              kind: "terminal",
              name: "Lost PC",
              registerId: reg!.id,
              status: "active",
              tokenHash: Buffer.alloc(32, 1),
            },
            {
              tenantId: SEED_TENANT_ID,
              outletId: SEED_OUTLET_ID,
              kind: "tablet",
              name: "Twin",
              status: "active",
              tokenHash: Buffer.alloc(32, 2),
            },
          ])
          .returning({ id: s.devices.id });
        await tx.insert(s.devices).values({
          tenantId: SEED_TENANT_ID,
          outletId: SEED_OUTLET_ID,
          kind: "tablet",
          name: "Twin",
          status: "active",
          tokenHash: Buffer.alloc(32, 3),
        });
        await tx.insert(s.sessions).values({
          tenantId: SEED_TENANT_ID,
          userId: user!.id,
          deviceId: a!.id,
          tokenHash: Buffer.alloc(32, 4),
          csrfHash: Buffer.alloc(32),
          expiresAt: new Date(Date.now() + 3_600_000),
        });
        return { lost: a!.id, twin: b!.id };
      });
      const listed = await listDevices(ctx);
      expect(listed.find((d) => d.id === ids.lost)).toMatchObject({
        name: "Lost PC",
        status: "active",
        binding: expect.any(String),
      });

      await expect(revokeDevice(ctx, manager, { name: "Twin" })).rejects.toThrow(/Use --id/);
      await expect(revokeDevice(ctx, manager, {})).rejects.toThrow(/--id/);
      await revokeDevice(ctx, manager, { name: "Lost PC" });
      await revokeDevice(ctx, manager, { id: ids.twin });
      await expect(revokeDevice(ctx, manager, { id: ids.twin })).rejects.toThrow(/No paired/);

      const [session] = await inTenant(ctx, (tx) =>
        tx.select().from(s.sessions).where(eq(s.sessions.deviceId, ids.lost)),
      );
      expect(session!.revokedAt).toBeInstanceOf(Date);
      expect((await listDevices(ctx)).some((d) => d.id === ids.lost)).toBe(false);
      expect((await listDevices(ctx, true)).find((d) => d.id === ids.lost)?.status).toBe("revoked");
      expect(await audits("device.revoked")).toHaveLength(2);
    });
  });
});
