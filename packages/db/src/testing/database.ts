import postgres from "postgres";
import { APP_ROLE, GUEST_ROLE, OWNER_ROLE, bootstrapDatabase } from "../bootstrap";
import { createDb } from "../client";
import { runMigrations } from "../migrate";
import { seedPhase1 } from "../seeds/phase1";

/** Test-only helpers for the disposable TEST_DATABASE_URL database. */

export const TEST_OWNER_PW = "owner-test-pw";
export const TEST_APP_PW = "app-test-pw";
export const TEST_GUEST_PW = "guest-test-pw";
export const TEST_PEPPER = "cd".repeat(32);

export function asRole(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}

/** Drops every app schema, re-creates roles, migrates and seeds. Returns the role URLs. */
export async function resetTestDatabase(
  adminUrl: string,
): Promise<{ ownerUrl: string; appUrl: string; guestUrl: string }> {
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(
      "drop schema if exists drizzle cascade; drop schema if exists reporting cascade; drop schema if exists pgboss cascade; drop schema if exists public cascade; create schema public;",
    );
  } finally {
    await admin.end();
  }
  await bootstrapDatabase({
    adminUrl,
    ownerPassword: TEST_OWNER_PW,
    appPassword: TEST_APP_PW,
    guestPassword: TEST_GUEST_PW,
  });
  const ownerUrl = asRole(adminUrl, OWNER_ROLE, TEST_OWNER_PW);
  const appUrl = asRole(adminUrl, APP_ROLE, TEST_APP_PW);
  const guestUrl = asRole(adminUrl, GUEST_ROLE, TEST_GUEST_PW);
  await runMigrations(ownerUrl);
  await seedTestDatabase(ownerUrl);
  return { ownerUrl, appUrl, guestUrl };
}

export async function seedTestDatabase(ownerUrl: string) {
  const h = createDb(ownerUrl, { max: 1 });
  try {
    return await h.db.transaction((tx) => seedPhase1(tx, { pinPepper: TEST_PEPPER }));
  } finally {
    await h.close();
  }
}

/**
 * A sibling database `<name>_<suffix>` on the same server, created when
 * missing. Suites in other packages use one so Turborepo can run them in
 * parallel with this package's tests, which reset TEST_DATABASE_URL itself.
 */
export async function siblingDatabase(adminUrl: string, suffix: string): Promise<string> {
  if (!/^[a-z0-9_]+$/.test(suffix)) throw new Error("suffix: lowercase letters, digits, _");
  const url = new URL(adminUrl);
  const name = `${url.pathname.slice(1)}_${suffix}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    const [row] = await admin<
      { n: number }[]
    >`select count(*)::int as n from pg_database where datname = ${name}`;
    if (!row?.n) await admin.unsafe(`create database "${name}"`);
  } finally {
    await admin.end();
  }
  url.pathname = `/${name}`;
  return url.toString();
}
