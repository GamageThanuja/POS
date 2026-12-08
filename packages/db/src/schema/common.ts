import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  check,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * Shared column builders (CLAUDE.md rules 1–4). Column names are snake_case
 * via the `casing: "snake_case"` option of the client and drizzle-kit.
 */

/** UUIDv7 primary key (PostgreSQL 18 `uuidv7()`). Offline clients supply their own v7 id. */
export const idColumn = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);

/** Money in integer minor units (CLAUDE.md rule 1). Read as bigint. */
export const money = () => bigint({ mode: "bigint" });

/** Quantities are numeric(18,3), read as strings to avoid floats (rule 2). */
export const quantity = () => numeric({ precision: 18, scale: 3 });

/** Percent rates such as 18.0000, read as strings. */
export const rate = () => numeric({ precision: 9, scale: 4 });

export const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid(),
};

/** Kept for code that predates the Phase 1 schema. */
export const auditColumns = timestamps;
export const moneyColumn = (name: string) => bigint(name, { mode: "bigint" });
export const quantityColumn = (name: string) => numeric(name, { precision: 18, scale: 3 });

/** `col IN ('a','b')` for CHECK constraints. Values are code constants, never user input. */
export function oneOf(col: AnyPgColumn, values: readonly string[]): SQL {
  for (const v of values) {
    if (!/^[a-z0-9_:.-]+$/i.test(v)) throw new Error(`Unsafe enum value: ${v}`);
  }
  return sql`${col} in (${sql.raw(values.map((v) => `'${v}'`).join(", "))})`;
}

/** A named CHECK that a text column holds one of `values`. */
export const enumCheck = (name: string, col: AnyPgColumn, values: readonly string[]) =>
  check(name, oneOf(col, values));

export const tenants = pgTable("tenants", {
  id: idColumn(),
  name: text().notNull(),
  currency: text().notNull().default("LKR"),
  timezone: text().notNull().default("Asia/Colombo"),
  ...timestamps,
});

/** tenant_id with its foreign key (every business table). */
export const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);
