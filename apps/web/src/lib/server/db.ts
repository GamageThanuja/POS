import "server-only";
import { createDb, type DbHandle } from "@pos/db";
import { env } from "@/env.server";

const globalForDb = globalThis as unknown as { posDb?: DbHandle };

/** One pool per server process (kept across dev hot reloads). Connects as pos_app. */
export function getDb(): DbHandle {
  globalForDb.posDb ??= createDb(env().DATABASE_URL, { max: 10 });
  return globalForDb.posDb;
}
