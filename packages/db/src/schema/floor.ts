import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { enumCheck, idColumn, money, tenantId, timestamps } from "./common";
import { orders } from "./orders";
import { outlets, users } from "./org";

/** Floor plan, customers and staff-side reservations (URS §4, §5). */

export const areas = pgTable(
  "areas",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    name: text().notNull(),
    sort: integer().notNull().default(0),
    gridW: integer().notNull().default(24),
    gridH: integer().notNull().default(16),
    bookable: boolean().notNull().default(true),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("areas_outlet_name_uq").on(t.outletId, t.name),
    check("areas_grid_check", sql`${t.gridW} > 0 and ${t.gridH} > 0`),
  ],
);

export const TABLE_SHAPES = ["square", "round", "oval", "long"] as const;
export const TABLE_STATUSES = ["free", "occupied", "bill_printed"] as const;

export const diningTables = pgTable(
  "dining_tables",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    areaId: uuid()
      .notNull()
      .references(() => areas.id),
    name: text().notNull(),
    shape: text().notNull(),
    x: integer().notNull(),
    y: integer().notNull(),
    w: integer().notNull(),
    h: integer().notNull(),
    seats: integer().notNull(),
    bookable: boolean().notNull().default(true),
    /** QR ordering (Phase 2). */
    qrEnabled: boolean().notNull().default(false),
    /** Part of the signed QR token; rotating the QR bumps it and the old card stops working. */
    qrTokenVersion: integer().notNull().default(1),
    status: text().notNull().default("free"),
    currentOrderId: uuid().references((): AnyPgColumn => orders.id),
    version: integer().notNull().default(1),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("dining_tables_outlet_name_uq").on(t.outletId, t.name),
    enumCheck("dining_tables_shape_check", t.shape, TABLE_SHAPES),
    enumCheck("dining_tables_status_check", t.status, TABLE_STATUSES),
    check(
      "dining_tables_geometry_check",
      sql`${t.x} >= 0 and ${t.y} >= 0 and ${t.w} > 0 and ${t.h} > 0 and ${t.seats} > 0`,
    ),
    check(
      "dining_tables_status_order_check",
      sql`(${t.status} = 'free') = (${t.currentOrderId} is null)`,
    ),
  ],
);

/** Tables joined to one order (merge, FR-TBL-09); the primary table is the order's own. */
export const tableLinks = pgTable(
  "table_links",
  {
    id: idColumn(),
    tenantId: tenantId(),
    orderId: uuid()
      .notNull()
      .references((): AnyPgColumn => orders.id),
    tableId: uuid()
      .notNull()
      .references(() => diningTables.id),
    linkedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    unlinkedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("table_links_active_uq")
      .on(t.tableId)
      .where(sql`${t.unlinkedAt} is null`),
    index("table_links_order_idx").on(t.orderId),
  ],
);

/** Customers for delivery, tax invoices and bookings (FR-PRM-06, FR-BIL-12). */
export const customers = pgTable(
  "customers",
  {
    id: idColumn(),
    tenantId: tenantId(),
    name: text().notNull(),
    /** Normalised phone, unique per tenant (FR-PRM-06). */
    phone: text(),
    email: text(),
    address: text(),
    taxNumber: text(),
    birthday: date(),
    notes: text(),
    creditAllowed: boolean().notNull().default(false),
    creditLimitMinor: money()
      .notNull()
      .default(sql`0`),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("customers_tenant_phone_uq")
      .on(t.tenantId, t.phone)
      .where(sql`${t.phone} is not null`),
    check("customers_credit_check", sql`${t.creditLimitMinor} >= 0`),
    check("customers_phone_check", sql`${t.phone} is null or ${t.phone} ~ '^\\+?[0-9]{6,15}$'`),
  ],
);

export const RESERVATION_STATUSES = ["booked", "seated", "cancelled", "no_show"] as const;

export const reservations = pgTable(
  "reservations",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    customerId: uuid().references(() => customers.id),
    name: text().notNull(),
    phone: text().notNull(),
    partySize: integer().notNull(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    durationMin: integer().notNull().default(90),
    areaId: uuid().references(() => areas.id),
    tableId: uuid().references(() => diningTables.id),
    source: text().notNull().default("phone"),
    status: text().notNull().default("booked"),
    note: text(),
    orderId: uuid().references((): AnyPgColumn => orders.id),
    createdByUser: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    enumCheck("reservations_source_check", t.source, ["phone", "walk_in", "online"]),
    enumCheck("reservations_status_check", t.status, RESERVATION_STATUSES),
    check("reservations_party_check", sql`${t.partySize} > 0 and ${t.durationMin} > 0`),
    check("reservations_seated_check", sql`(${t.status} = 'seated') = (${t.orderId} is not null)`),
    index("reservations_outlet_start_idx").on(t.outletId, t.startsAt),
    index("reservations_table_start_idx").on(t.tableId, t.startsAt),
  ],
);

/** Blocked dates or areas (FR-RES-09). */
export const blockedPeriods = pgTable(
  "blocked_periods",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    areaId: uuid().references(() => areas.id),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    reason: text().notNull(),
    ...timestamps,
  },
  (t) => [check("blocked_periods_range_check", sql`${t.endsAt} > ${t.startsAt}`)],
);
