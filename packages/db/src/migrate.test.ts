import { isUuidV7 } from "@pos/core/id";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_ROLE, OWNER_ROLE, bootstrapDatabase } from "./bootstrap";
import { runMigrations } from "./migrate";

/**
 * Integration test against the disposable test database
 * (`docker compose --profile test up -d testdb`, or the CI service container).
 * Skipped when TEST_DATABASE_URL is unset; never point it at real data.
 */
const adminUrl = process.env.TEST_DATABASE_URL;

function asRole(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}

const OWNER_PW = "owner-test-pw";
const APP_PW = "app-test-pw";
const GUEST_PW = "guest-test-pw";

describe.skipIf(!adminUrl)("bootstrap + migrations (integration)", () => {
  let admin: postgres.Sql;
  let app: postgres.Sql;
  const ownerUrl = adminUrl ? asRole(adminUrl, OWNER_ROLE, OWNER_PW) : "";

  beforeAll(async () => {
    await bootstrapDatabase({
      adminUrl: adminUrl!,
      ownerPassword: OWNER_PW,
      appPassword: APP_PW,
      guestPassword: GUEST_PW,
    });
    await runMigrations(ownerUrl);
    admin = postgres(adminUrl!, { max: 1, onnotice: () => {} });
    app = postgres(asRole(adminUrl!, APP_ROLE, APP_PW), { max: 1, onnotice: () => {} });
  });

  afterAll(async () => {
    await admin?.end({ timeout: 5 });
    await app?.end({ timeout: 5 });
  });

  it("bootstrap and migrations are idempotent", async () => {
    await bootstrapDatabase({
      adminUrl: adminUrl!,
      ownerPassword: OWNER_PW,
      appPassword: APP_PW,
      guestPassword: GUEST_PW,
    });
    await expect(runMigrations(ownerUrl)).resolves.toBeUndefined();
  });

  it("creates least-privilege roles that cannot bypass RLS", async () => {
    const rows = await admin<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }[]>`
      select rolname, rolsuper, rolbypassrls from pg_roles
      where rolname in (${OWNER_ROLE}, ${APP_ROLE}) order by rolname`;
    expect(rows).toEqual([
      { rolname: APP_ROLE, rolsuper: false, rolbypassrls: false },
      { rolname: OWNER_ROLE, rolsuper: false, rolbypassrls: false },
    ]);
  });

  it("does not let the app role create objects in public", async () => {
    await expect(app`create table public.should_fail (id int)`).rejects.toThrow(
      /permission denied/,
    );
  });

  it("sets the database time zone to Asia/Colombo (NFR-09)", async () => {
    const [row] = await app<{ TimeZone: string }[]>`show timezone`;
    expect(row?.TimeZone).toBe("Asia/Colombo");
  });

  it("creates the reporting schema", async () => {
    const rows =
      await admin`select 1 from information_schema.schemata where schema_name = 'reporting'`;
    expect(rows).toHaveLength(1);
  });

  it("generates time-ordered UUIDv7 ids with the PostgreSQL 18 built-in", async () => {
    const rows = await app<
      { id: string }[]
    >`select uuidv7()::text as id from generate_series(1, 50)`;
    const ids = rows.map((r) => r.id);
    expect(ids.every(isUuidV7)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("exposes the transaction tenant for RLS via app_tenant_id()", async () => {
    const [unset] = await app<{ t: string | null }[]>`select app_tenant_id() as t`;
    expect(unset!.t).toBeNull();
    const tenant = "0193b3a0-0000-7000-8000-000000000001";
    const result = await app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${tenant}, true)`;
      const [row] = await tx<{ t: string }[]>`select app_tenant_id()::text as t`;
      return row!.t;
    });
    expect(result).toBe(tenant);
    // set_config(..., true) is transaction-local: nothing leaks to the next transaction.
    const [after] = await app<{ t: string | null }[]>`select app_tenant_id() as t`;
    expect(after!.t).toBeNull();
  });
});
