import { readFileSync } from "node:fs";
import { heartbeatAge } from "./heartbeat";

/** Docker HEALTHCHECK: healthy when the heartbeat is under 60 s old. */
const file = process.env.WORKER_HEARTBEAT_FILE ?? "/tmp/worker-heartbeat";
let content: string | undefined;
try {
  content = readFileSync(file, "utf8");
} catch {
  content = undefined;
}
process.exit(heartbeatAge(content) < 60_000 ? 0 : 1);
