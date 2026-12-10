import "server-only";
import { createDb, type DbHandle } from "@pos/db";
import { env } from "@/env.server";

const g = globalThis as unknown as { guestDb?: DbHandle };

/** One pool per process. Connects as pos_guest (decision D1), never as pos_app. */
export function getDb(): DbHandle {
  g.guestDb ??= createDb(env().GUEST_DATABASE_URL, { max: 5 });
  return g.guestDb;
}
