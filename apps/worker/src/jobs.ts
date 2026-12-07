import type { Logger } from "@pos/config/logger";
import type { PgBoss } from "pg-boss";

/**
 * Registers queues and handlers. Jobs arrive with their milestones:
 * notification outbox (M2), unaccepted-order alerts (M6), reservation
 * no-show timers (M4), journal posting retries (M3).
 */
export async function registerJobs(_boss: PgBoss, _log: Logger): Promise<string[]> {
  return [];
}
