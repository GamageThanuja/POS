import "server-only";
import {
  DEFAULT_AUTH_SETTINGS,
  parseSetting,
  type Settings,
  type SettingsKey,
} from "@pos/contracts/settings";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";

/** The value of `key` in effect now for the outlet (effective-dated rows, latest first). */
export async function getSetting<K extends SettingsKey>(
  tx: Transaction,
  outletId: string,
  key: K,
): Promise<Settings[K] | undefined> {
  const rows = await tx.execute<{ value: unknown }>(sql`
    select value from settings
    where outlet_id = ${outletId} and key = ${key} and effective_from <= now()
    order by effective_from desc limit 1`);
  const row = rows[0];
  return row ? parseSetting(key, row.value) : undefined;
}

export async function getAuthSettings(
  tx: Transaction,
  outletId: string,
): Promise<Settings["auth"]> {
  return (await getSetting(tx, outletId, "auth")) ?? DEFAULT_AUTH_SETTINGS;
}

/** FR-USR-02: the idle lock. Owner 2026-12-11: 15 minutes. */
export const DEFAULT_IDLE_LOCK_SECONDS = 900;
export async function getIdleLockSeconds(tx: Transaction, outletId: string): Promise<number> {
  return (await getSetting(tx, outletId, "ordering"))?.idleLockSeconds ?? DEFAULT_IDLE_LOCK_SECONDS;
}
