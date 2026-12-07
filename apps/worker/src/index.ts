import { parseEnv, serviceEnvSchema } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { createLogger } from "@pos/config/logger";
import { PgBoss } from "pg-boss";
import { startHeartbeat } from "./heartbeat";
import { registerJobs } from "./jobs";

/** Background worker: pg-boss on the app database (schema `pgboss`, owned by pos_app). */
const log = createLogger({ name: "worker" });

loadRootEnv();
const env = parseEnv(serviceEnvSchema, process.env);

let healthy = false;
const boss = new PgBoss({
  connectionString: env.DATABASE_URL,
  schema: "pgboss",
  // The schema is created (owned by pos_app) by the migrate step; pos_app may not CREATE SCHEMA.
  createSchema: false,
  application_name: "pos-worker",
});
boss.on("error", (error) => {
  log.error({ err: error }, "pg-boss error");
});

await boss.start();
const registered = await registerJobs(boss, log);
healthy = true;
const stopHeartbeat = startHeartbeat(
  process.env.WORKER_HEARTBEAT_FILE ?? "/tmp/worker-heartbeat",
  () => healthy,
);
log.info({ jobs: registered }, "worker started");

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  healthy = false;
  stopHeartbeat();
  log.info({ signal }, "worker stopping");
  await boss.stop({ graceful: true, timeout: 30_000 });
  log.info("worker stopped");
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => {
  log.fatal({ err }, "unhandled rejection");
  process.exit(1);
});
