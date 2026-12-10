import { parseEventPayload, REALTIME_CHANNEL, type RealtimeEvent } from "@pos/contracts/events";
import { parseSetting } from "@pos/contracts/settings";
import { computeTotals } from "@pos/core/pricing";
import { w5Lines } from "@pos/core/pricing/fixtures";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetTestDatabase, seedTestDatabase } from "./testing/database";
import { SEED_OUTLET_ID, SEED_TENANT_ID } from "./seeds/data";

/**
 * Integration tests for the Phase 1 schema on PostgreSQL 18 (docs/plans/M1.md §5).
 * Run against the disposable test database only.
 */
const adminUrl = process.env.TEST_DATABASE_URL;
const TENANT_B = "019af000-0000-7000-8000-0000000000b1";
const OUTLET_B = "019af000-0000-7000-8000-0000000000b2";

describe.skipIf(!adminUrl)("Phase 1 schema (integration)", () => {
  let owner: postgres.Sql;
  let app: postgres.Sql;
  let ownerUrl: string;
  let appUrl: string;

  /** Runs `fn` in a transaction as pos_app with the tenant set, like the web app will. */
  const asTenant = <T>(tenant: string | null, fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    app.begin(async (tx) => {
      if (tenant) await tx`select set_config('app.tenant_id', ${tenant}, true)`;
      return fn(tx);
    }) as Promise<T>;

  const seedOnce = () => seedTestDatabase(ownerUrl);

  beforeAll(async () => {
    ({ ownerUrl, appUrl } = await resetTestDatabase(adminUrl!));
    owner = postgres(ownerUrl, { max: 2, onnotice: () => {} });
    app = postgres(appUrl, { max: 25, onnotice: () => {} });
    // A second tenant, created the same way (owner + tenant set).
    await owner.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${TENANT_B}, true)`;
      await tx`insert into tenants (id, name) values (${TENANT_B}, 'Other Restaurant')`;
      await tx`insert into outlets (id, tenant_id, code, name) values (${OUTLET_B}, ${TENANT_B}, 'MAIN', 'Other')`;
      await tx`insert into roles (tenant_id, code, name) values (${TENANT_B}, 'waiter', 'Waiter')`;
    });
  });

  afterAll(async () => {
    await owner?.end({ timeout: 5 });
    await app?.end({ timeout: 5 });
  });

  describe("seed", () => {
    it("creates the §5.6 data set", async () => {
      const counts = await asTenant(
        SEED_TENANT_ID,
        (tx) => tx<{ t: string; n: number }[]>`
        select 'areas' t, count(*)::int n from areas
        union all select 'tables', count(*)::int from dining_tables
        union all select 'stations', count(*)::int from stations
        union all select 'users', count(*)::int from users
        union all select 'roles', count(*)::int from roles
        union all select 'items', count(*)::int from menu_items
        union all select 'combos', count(*)::int from menu_items where is_combo
        union all select 'price_lists', count(*)::int from price_lists
        union all select 'printers', count(*)::int from printers
        union all select 'station_printers', count(*)::int from station_printers`,
      );
      expect(Object.fromEntries(counts.map((r) => [r.t, r.n]))).toEqual({
        areas: 3,
        tables: 22,
        stations: 4,
        users: 8,
        roles: 5,
        items: 75,
        combos: 3,
        price_lists: 2,
        printers: 4,
        station_printers: 2,
      });
    });

    it("is idempotent: a second run adds nothing", async () => {
      const count = () =>
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx<{ n: number }[]>`
          select (select count(*) from menu_items) + (select count(*) from users) + (select count(*) from dining_tables)
               + (select count(*) from settings) + (select count(*) from addon_options) + (select count(*) from combo_choices)
               + (select count(*) from price_list_items) + (select count(*) from account_mappings) + (select count(*) from role_permissions) as n`,
        );
      const before = (await count())[0]!.n;
      await seedOnce();
      expect((await count())[0]!.n).toBe(before);
    });

    it("stores PINs as argon2id only", async () => {
      const rows = await asTenant(
        SEED_TENANT_ID,
        (tx) => tx<{ h: string }[]>`select pin_hash h from users`,
      );
      expect(rows.every((r) => r.h.startsWith("$argon2id$"))).toBe(true);
      expect(rows.some((r) => /^\d{4,6}$/.test(r.h))).toBe(false);
    });

    it("seeded tax, service charge and no rounding give the W5 fixture to the cent: 11,552.20", async () => {
      const [sc, rounding, vat] = await asTenant(SEED_TENANT_ID, async (tx) => [
        (
          await tx<{ value: unknown }[]>`select value from settings where key = 'service_charge'`
        )[0]!.value,
        (await tx<{ value: unknown }[]>`select value from settings where key = 'rounding'`)[0]!
          .value,
        (
          await tx<{ rate: string }[]>`select rate_percent::text rate from taxes where code = 'VAT'`
        )[0]!.rate,
      ]);
      const r = computeTotals({
        orderType: "dine_in",
        lines: w5Lines,
        config: {
          serviceCharge: parseSetting("service_charge", sc),
          taxes: [
            { id: "vat", name: "VAT", ratePercent: vat, inclusive: false, taxGroupIds: ["STD"] },
          ],
          roundingIncrementMinor: BigInt(parseSetting("rounding", rounding).incrementMinor),
        },
      });
      // Owner 2026-12-09: no total rounding, so W5's 11,552.20 is charged as is.
      expect(r.roundingMinor).toBe(0n);
      expect(r.totalMinor).toBe(1_155_220n);
    });
  });

  describe("row level security (tenant isolation)", () => {
    it("every table with tenant_id has RLS and the tenant_isolation policy", async () => {
      const rows = await owner<{ table: string; rls: boolean; force: boolean; policies: number }[]>`
        select c.relname as table, c.relrowsecurity as rls, c.relforcerowsecurity as force,
               (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'tenant_isolation') as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'`;
      expect(rows.length).toBeGreaterThan(60);
      for (const r of rows) {
        expect(r, r.table).toMatchObject({ rls: true, policies: 1 });
        expect(r.force, r.table).toBe(
          !["devices", "sessions", "bo_sessions", "print_agents", "outlets"].includes(r.table),
        );
      }
    });

    it("with no tenant set, the app sees nothing and can write nothing", async () => {
      const rows = await asTenant(null, (tx) => tx`select id from menu_items`);
      expect(rows).toHaveLength(0);
      await expect(
        asTenant(
          null,
          (tx) =>
            tx`insert into areas (tenant_id, outlet_id, name) values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'X')`,
        ),
      ).rejects.toThrow(/row-level security/);
    });

    it("tenant B cannot read, change or insert tenant A data", async () => {
      const seen = await asTenant(
        TENANT_B,
        (tx) => tx<{ n: number }[]>`
        select (select count(*) from outlets)::int + (select count(*) from menu_items)::int + (select count(*) from users)::int as n`,
      );
      expect(seen[0]!.n).toBe(1); // only its own outlet
      const updated = await asTenant(TENANT_B, (tx) => tx`update menu_items set price_minor = 1`);
      expect(updated.count).toBe(0);
      const deleted = await asTenant(TENANT_B, (tx) => tx`delete from settings`);
      expect(deleted.count).toBe(0);
      await expect(
        asTenant(
          TENANT_B,
          (tx) =>
            tx`insert into areas (tenant_id, outlet_id, name) values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'Hijack')`,
        ),
      ).rejects.toThrow(/row-level security/);
    });

    it("the tenant setting does not leak between transactions on one connection", async () => {
      const single = postgres(appUrl, { max: 1, onnotice: () => {} });
      try {
        await single.begin(async (tx) => {
          await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
        });
        expect(await single`select id from menu_items`).toHaveLength(0);
      } finally {
        await single.end();
      }
    });
  });

  describe("auth resolvers (M2, docs/plans/M2.md §2)", () => {
    const DEVICE = "019af000-0000-7000-8000-0000000000d1";
    const hash = Buffer.alloc(32, 7);

    beforeAll(async () => {
      await asTenant(SEED_TENANT_ID, async (tx) => {
        const [reg] = await tx<{ id: string }[]>`select id from registers limit 1`;
        await tx`insert into devices (id, tenant_id, outlet_id, kind, name, register_id, status, token_hash)
                 values (${DEVICE}, ${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'terminal', 'Resolver test', ${reg!.id}, 'active', ${hash})`;
      });
    });

    it("pos_app reads no outlet without a tenant, but the directory lists ids and names", async () => {
      expect(await asTenant(null, (tx) => tx`select id from outlets`)).toHaveLength(0);
      const dir = await asTenant(
        null,
        (tx) => tx<{ outlet_id: string; tenant_id: string; code: string; name: string }[]>`
          select * from auth_outlet_directory()`,
      );
      expect(dir.map((d) => d.outlet_id).sort()).toEqual([SEED_OUTLET_ID, OUTLET_B].sort());
      expect(Object.keys(dir[0]!).sort()).toEqual(["code", "name", "outlet_id", "tenant_id"]);
    });

    it("resolves a device token hash to its tenant only, and never a revoked one", async () => {
      const [hit] = await asTenant(null, (tx) => tx`select * from auth_device_tenant(${hash})`);
      expect(hit).toEqual({ device_id: DEVICE, tenant_id: SEED_TENANT_ID });
      expect(
        await asTenant(null, (tx) => tx`select * from auth_device_tenant(${Buffer.alloc(32, 8)})`),
      ).toHaveLength(0);
    });

    it("revoking a device revokes its open sessions, and the session resolver stops", async () => {
      const sessionHash = Buffer.alloc(32, 9);
      await asTenant(SEED_TENANT_ID, async (tx) => {
        const [u] = await tx<{ id: string }[]>`select id from users limit 1`;
        await tx`insert into sessions (tenant_id, user_id, device_id, token_hash, csrf_hash, expires_at)
                 values (${SEED_TENANT_ID}, ${u!.id}, ${DEVICE}, ${sessionHash}, ${Buffer.alloc(32)}, now() + interval '1 hour')`;
      });
      expect(
        await asTenant(null, (tx) => tx`select * from auth_session_tenant(${sessionHash})`),
      ).toHaveLength(1);
      await asTenant(
        SEED_TENANT_ID,
        (tx) => tx`update devices set status = 'revoked' where id = ${DEVICE}`,
      );
      expect(
        await asTenant(null, (tx) => tx`select * from auth_session_tenant(${sessionHash})`),
      ).toHaveLength(0);
      expect(
        await asTenant(null, (tx) => tx`select * from auth_device_tenant(${hash})`),
      ).toHaveLength(0);
    });

    it("an active terminal needs a register and an active KDS a station", async () => {
      await expect(
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx`insert into devices (tenant_id, outlet_id, kind, name, status)
                     values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'terminal', 'No register', 'active')`,
        ),
      ).rejects.toThrow(/devices_binding_check/);
      await expect(
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx`insert into devices (tenant_id, outlet_id, kind, name, status)
                     values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'kds', 'No station', 'active')`,
        ),
      ).rejects.toThrow(/devices_binding_check/);
    });
  });

  describe("tenant-scoped foreign keys (review M1 #4)", () => {
    it("every single-column FK between tenant tables has a tenant-scoped twin", async () => {
      const missing = await owner<{ child: string; col: string }[]>`
        select src.relname as child, att.attname as col
        from pg_constraint con
        join pg_class src on src.oid = con.conrelid
        join pg_class dst on dst.oid = con.confrelid
        join pg_namespace n on n.oid = src.relnamespace
        join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
        where con.contype = 'f' and n.nspname = 'public' and array_length(con.conkey, 1) = 1
          and dst.relname <> 'tenants' and att.attname <> 'tenant_id'
          and exists (select 1 from pg_attribute a where a.attrelid = con.conrelid and a.attname = 'tenant_id')
          and exists (select 1 from pg_attribute a where a.attrelid = con.confrelid and a.attname = 'tenant_id')
          and not exists (
            select 1 from pg_constraint c2
            where c2.conrelid = con.conrelid and c2.contype = 'f' and c2.confrelid = con.confrelid
              and array_length(c2.conkey, 1) = 2 and att.attnum = any(c2.conkey))`;
      expect(missing).toEqual([]);
    });

    it("a tenant cannot point its rows at another tenant's parent rows", async () => {
      await expect(
        asTenant(
          TENANT_B,
          (tx) => tx`insert into registers (tenant_id, outlet_id, code, name, bill_prefix)
                                      values (${TENANT_B}, ${SEED_OUTLET_ID}, 'X1', 'Sneaky', 'X')`,
        ),
      ).rejects.toThrow(/registers_outlet_id_tfk/);
    });

    it("numbers are per tenant even for the same scope id", async () => {
      const scope = "019af000-0000-7000-8000-00000000abcd";
      const a = await asTenant(
        SEED_TENANT_ID,
        (tx) => tx<{ n: number }[]>`select app_next_number(${scope}, 'k') n`,
      );
      const b = await asTenant(
        TENANT_B,
        (tx) => tx<{ n: number }[]>`select app_next_number(${scope}, 'k') n`,
      );
      expect([a[0]!.n, b[0]!.n]).toEqual([1, 1]);
    });
  });

  describe("append-only records (FR-RPT-03)", () => {
    it("the app can insert audit rows but never update or delete them", async () => {
      const [row] = await asTenant(
        SEED_TENANT_ID,
        (tx) => tx<{ id: string }[]>`
        insert into audit_log (tenant_id, outlet_id, action, entity_type) values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'test', 'none') returning id`,
      );
      await expect(
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx`update audit_log set action = 'x' where id = ${row!.id}`,
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        asTenant(SEED_TENANT_ID, (tx) => tx`delete from audit_log where id = ${row!.id}`),
      ).rejects.toThrow(/permission denied/);
    });

    it("not even the schema owner can change them", async () => {
      await expect(
        owner.begin(async (tx) => {
          await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
          await tx`update audit_log set action = 'tampered'`;
        }),
      ).rejects.toThrow(/append-only/);
    });
  });

  describe("journals (FR-INT-01, -03)", () => {
    const accountId = (tx: postgres.TransactionSql, code: string) =>
      tx<{ id: string }[]>`select id from chart_of_accounts where code = ${code}`.then(
        (r) => r[0]!.id,
      );

    const post = (lines: [string, number, number][], date = "2026-12-05") =>
      asTenant(SEED_TENANT_ID, async (tx) => {
        const [entry] = await tx<{ id: string }[]>`
          insert into journal_entries (tenant_id, outlet_id, entry_date, source, source_id, memo)
          values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${date}, 'z_report', uuidv7(), 'test') returning id`;
        for (const [code, dr, cr] of lines) {
          await tx`insert into journal_lines (tenant_id, entry_id, account_id, purpose, debit_minor, credit_minor)
                   values (${SEED_TENANT_ID}, ${entry!.id}, ${await accountId(tx, code)}, 'test', ${dr}, ${cr})`;
        }
        return entry!.id;
      });

    it("accepts a balanced journal", async () => {
      await expect(
        post([
          ["1010", 1000, 0],
          ["4010", 0, 1000],
        ]),
      ).resolves.toBeTruthy();
    });

    it("rejects an unbalanced journal at commit", async () => {
      await expect(
        post([
          ["1010", 1000, 0],
          ["4010", 0, 900],
        ]),
      ).rejects.toThrow(/does not balance/);
    });

    it("rejects an entry without lines", async () => {
      await expect(post([])).rejects.toThrow(/has no lines/);
    });

    it("rejects a line with both or neither side", async () => {
      await expect(post([["1010", 0, 0]])).rejects.toThrow(/journal_lines_side_check/);
    });

    it("rejects posting into a locked period", async () => {
      await owner.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
        await tx`insert into fiscal_periods (tenant_id, starts_on, ends_on, locked_at) values (${SEED_TENANT_ID}, '2026-11-01', '2026-11-30', now())`;
      });
      await expect(
        post(
          [
            ["1010", 1, 0],
            ["4010", 0, 1],
          ],
          "2026-11-15",
        ),
      ).rejects.toThrow(/locked/);
    });
  });

  describe("numbering (FR-BIL-13, FR-OFF-03)", () => {
    it("issues each number once under concurrency, with no gaps", async () => {
      const scope = "019af000-0000-7000-8000-00000000c0de";
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          asTenant(
            SEED_TENANT_ID,
            (tx) => tx<{ n: number }[]>`select app_next_number(${scope}, 'bill') n`,
          ),
        ),
      );
      const numbers = results.map((r) => r[0]!.n).sort((a, b) => a - b);
      expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    });

    it("reserves offline blocks that never overlap the sequence", async () => {
      const scope = "019af000-0000-7000-8000-00000000b10c";
      const take = (sql: string) =>
        asTenant(SEED_TENANT_ID, (tx) => tx.unsafe<{ n: number }[]>(sql, [scope])).then(
          (r) => r[0]!.n,
        );
      expect(await take("select app_next_number($1, 'bill') n")).toBe(1);
      expect(await take("select app_reserve_numbers($1, 'bill', 50) n")).toBe(2);
      expect(await take("select app_next_number($1, 'bill') n")).toBe(52);
      await expect(take("select app_reserve_numbers($1, 'bill', 0) n")).rejects.toThrow(
        /at least 1/,
      );
    });
  });

  describe("realtime triggers", () => {
    it("emit id-only events that match the contracts schema", async () => {
      const listener = postgres(appUrl, { max: 1, onnotice: () => {} });
      const events: RealtimeEvent[] = [];
      try {
        await listener.listen(REALTIME_CHANNEL, (payload) => {
          const e = parseEventPayload(payload);
          if (e) events.push(e);
          else throw new Error(`invalid payload ${payload}`);
        });
        await asTenant(SEED_TENANT_ID, async (tx) => {
          await tx`update dining_tables set version = version + 1 where name = '5'`;
          await tx`update item_availability set sold_out = not sold_out, version = version + 1
                   where item_id = (select id from menu_items where code = 'KT01')`;
        });
        await new Promise((r) => setTimeout(r, 300));
        expect(events.map((e) => e.type).sort()).toEqual(["item.availability", "table.updated"]);
        expect(
          events.every((e) => e.tenantId === SEED_TENANT_ID && e.outletId === SEED_OUTLET_ID),
        ).toBe(true);
        expect(events.find((e) => e.type === "table.updated")!.version).toBe(2);
      } finally {
        await listener.end();
      }
    });
  });

  describe("constraints", () => {
    it("refuses two item codes that differ only by case", async () => {
      await expect(
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx`update menu_items set code = 'kt02' where code = 'KT01'`,
        ),
      ).rejects.toThrow(/menu_items_outlet_code_ci_uq/);
    });

    it("rejects money floats-by-mistake and broken invariants", async () => {
      await expect(
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx`update menu_items set price_minor = -1 where code = 'KT01'`,
        ),
      ).rejects.toThrow(/menu_items_price_check/);
      await expect(
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx`update dining_tables set status = 'occupied' where name = '1'`,
        ),
      ).rejects.toThrow(/dining_tables_status_order_check/);
      await expect(
        asTenant(
          SEED_TENANT_ID,
          (tx) => tx`update stations set red_after_s = 10 where code = 'KITCHEN'`,
        ),
      ).rejects.toThrow(/stations_timers_check/);
    });
  });
});
