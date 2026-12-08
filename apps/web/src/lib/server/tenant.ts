import "server-only";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { getDb } from "./db";

/**
 * Every business operation is one transaction with the tenant set for row
 * level security (CLAUDE.md: RLS on app.tenant_id, set_config(..., true)).
 */
export async function inTenant<T>(
  tenantId: string,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return getDb().db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}
