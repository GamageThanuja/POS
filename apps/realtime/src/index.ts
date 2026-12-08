import { parseEnv, realtimeEnvSchema } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { createLogger } from "@pos/config/logger";
import postgres from "postgres";
import { sessionAuthenticator } from "./auth";
import { createRealtimeServer } from "./server";

const log = createLogger({ name: "realtime" });

loadRootEnv();
const env = parseEnv(realtimeEnvSchema, process.env);

// LISTEN needs a dedicated session connection; postgres.js reconnects and re-listens on drops.
const sql = postgres(env.DATABASE_URL, { max: 4, onnotice: () => {} });

const server = createRealtimeServer({
  sql,
  // Staff and kitchen screens by session cookie (M2); print agents by token in M7.
  authenticate: sessionAuthenticator(sql),
  log,
  origin: new URL(env.APP_URL).origin,
});

server.http.listen(env.REALTIME_PORT, () =>
  log.info({ port: env.REALTIME_PORT }, "realtime started"),
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "realtime stopping");
  await server.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => {
  log.fatal({ err }, "unhandled rejection");
  process.exit(1);
});
