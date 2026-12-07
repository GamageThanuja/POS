import { parseEnv, realtimeEnvSchema } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { createLogger } from "@pos/config/logger";
import postgres from "postgres";
import { createRealtimeServer, denyAll } from "./server";

const log = createLogger({ name: "realtime" });

loadRootEnv();
const env = parseEnv(realtimeEnvSchema, process.env);

const server = createRealtimeServer({
  // LISTEN needs a dedicated session connection; postgres.js reconnects and re-listens on drops.
  sql: postgres(env.DATABASE_URL, { max: 2, onnotice: () => {} }),
  authenticate: denyAll,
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
