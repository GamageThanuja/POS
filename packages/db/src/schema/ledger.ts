import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { enumCheck, idColumn, money, tenantId, timestamps } from "./common";
import { outlets } from "./org";

/**
 * Minimal ledger owned by the future finance module (URS §17, FR-INT-01..-03).
 * The POS only posts balanced, immutable journals; accounts are placeholders
 * until the owner maps the real chart.
 */

export const chartOfAccounts = pgTable(
  "chart_of_accounts",
  {
    id: idColumn(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    type: text().notNull(),
    placeholder: boolean().notNull().default(true),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("chart_of_accounts_tenant_code_uq").on(t.tenantId, t.code),
    enumCheck("chart_of_accounts_type_check", t.type, [
      "asset",
      "liability",
      "equity",
      "income",
      "expense",
    ]),
  ],
);

/** Purpose → account (purposes from @pos/core/accounting). */
export const accountMappings = pgTable(
  "account_mappings",
  {
    id: idColumn(),
    tenantId: tenantId(),
    purpose: text().notNull(),
    accountId: uuid()
      .notNull()
      .references(() => chartOfAccounts.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("account_mappings_tenant_purpose_uq").on(t.tenantId, t.purpose)],
);

/** Reposting is impossible once a period is locked (FR-INT-03). */
export const fiscalPeriods = pgTable(
  "fiscal_periods",
  {
    id: idColumn(),
    tenantId: tenantId(),
    startsOn: date().notNull(),
    endsOn: date().notNull(),
    lockedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check("fiscal_periods_range_check", sql`${t.endsOn} >= ${t.startsOn}`),
    uniqueIndex("fiscal_periods_tenant_start_uq").on(t.tenantId, t.startsOn),
  ],
);

/** Append-only; a deferred trigger rejects any entry whose lines don't balance. */
export const journalEntries = pgTable(
  "journal_entries",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    entryDate: date().notNull(),
    source: text().notNull(),
    sourceId: uuid().notNull(),
    memo: text().notNull(),
    postedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    // Corrections are new entries (CLAUDE.md rule 5): reversal or adjustment.
    enumCheck("journal_entries_source_check", t.source, [
      "z_report",
      "bill",
      "reversal",
      "adjustment",
    ]),
    uniqueIndex("journal_entries_source_uq").on(t.source, t.sourceId),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: idColumn(),
    tenantId: tenantId(),
    entryId: uuid()
      .notNull()
      .references(() => journalEntries.id),
    accountId: uuid()
      .notNull()
      .references(() => chartOfAccounts.id),
    purpose: text().notNull(),
    debitMinor: money()
      .notNull()
      .default(sql`0`),
    creditMinor: money()
      .notNull()
      .default(sql`0`),
    memo: text().notNull().default(""),
    refType: text(),
    refId: uuid(),
    ...timestamps,
  },
  (t) => [
    check(
      "journal_lines_side_check",
      sql`${t.debitMinor} >= 0 and ${t.creditMinor} >= 0 and (${t.debitMinor} > 0) <> (${t.creditMinor} > 0)`,
    ),
    index("journal_lines_entry_idx").on(t.entryId),
  ],
);
