import { dbToolEnvSchema, parseEnv } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { createLogger } from "@pos/config/logger";
import { bootstrapDatabase } from "../bootstrap";
import { runMigrations } from "../migrate";

const log = createLogger({ name: "db:migrate" });

loadRootEnv();
const env = parseEnv(dbToolEnvSchema, process.env);
const started = Date.now();
await bootstrapDatabase({
  adminUrl: env.ADMIN_DATABASE_URL,
  ownerPassword: env.DB_OWNER_PASSWORD,
  appPassword: env.DB_APP_PASSWORD,
  guestPassword: env.DB_GUEST_PASSWORD,
});
log.info("roles bootstrapped");
await runMigrations(env.MIGRATION_DATABASE_URL);
log.info({ ms: Date.now() - started }, "migrations applied");
