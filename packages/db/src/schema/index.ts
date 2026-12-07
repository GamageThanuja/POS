/**
 * Drizzle schema root. Business tables arrive milestone by milestone
 * (M1: full Phase 1 schema). Every business table must include `auditColumns`
 * and a `tenant_id` (CLAUDE.md rule 4).
 */
export * from "./common";
