import { dbToolEnvSchema, parseEnv } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { createLogger } from "@pos/config/logger";
import postgres from "postgres";
import { bootstrapDatabase } from "../bootstrap";
import { runMigrations } from "../migrate";

const log = createLogger({ name: "db:reset" });

loadRootEnv();
const env = parseEnv(dbToolEnvSchema, process.env);

if (env.NODE_ENV === "production") {
  log.error("refusing to reset a database when NODE_ENV=production");
  process.exit(1);
}
if (!process.argv.includes("--force")) {
  log.error("db:reset drops ALL app data. Re-run with: pnpm db:reset -- --force");
  process.exit(1);
}

const sql = postgres(env.ADMIN_DATABASE_URL, { max: 1, onnotice: () => {} });
try {
  await sql.unsafe(`
    drop schema if exists drizzle cascade;
    drop schema if exists reporting cascade;
    drop schema if exists pgboss cascade;
    drop schema if exists public cascade;
    create schema public;
  `);
  log.info("app schemas dropped");
} finally {
  await sql.end({ timeout: 5 });
}
await bootstrapDatabase({
  adminUrl: env.ADMIN_DATABASE_URL,
  ownerPassword: env.DB_OWNER_PASSWORD,
  appPassword: env.DB_APP_PASSWORD,
  guestPassword: env.DB_GUEST_PASSWORD,
});
await runMigrations(env.MIGRATION_DATABASE_URL);
log.info("database reset and migrated");
