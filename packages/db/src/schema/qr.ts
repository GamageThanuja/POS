import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { bytea, enumCheck, idColumn, money, tenantId, timestamps } from "./common";
import { diningTables } from "./floor";
import { orderRounds, orders } from "./orders";
import { outlets, users } from "./org";

/** QR ordering and the back-office session (Phase 2, docs/plans/P2-QR.md). */

export const QR_ORDER_STATUSES = ["pending", "queued", "sent", "rejected"] as const;

/** One line a guest asked for. The server reprices it when the order is sent. */
export interface QrOrderLine {
  id: string;
  itemId: string;
  quantity: number;
  addonOptionIds: string[];
  note?: string;
}

/**
 * What a guest sends from the table's QR (FR-QR-03, -04). The guest's UUID is the
 * id, so a resend is a no-op. The staff side turns it into a round: the first of a
 * seating waits for the waiter (pending), later ones go straight through (queued).
 */
export const qrOrders = pgTable(
  "qr_orders",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    tableId: uuid()
      .notNull()
      .references(() => diningTables.id),
    /**
     * The seating: the table's open order when the guest ordered, or null when the
     * table was free (owner 2026-12-11). Accepting it then opens the table's order.
     */
    orderId: uuid().references(() => orders.id),
    status: text().notNull(),
    lines: jsonb().$type<QrOrderLine[]>().notNull(),
    /** The guest's own estimate, for the waiter's list only; the bill is repriced. */
    previewMinor: money().notNull(),
    guestNote: text(),
    rejectReason: text(),
    decidedBy: uuid().references(() => users.id),
    decidedAt: timestamp({ withTimezone: true }),
    roundId: uuid().references(() => orderRounds.id),
    ...timestamps,
  },
  (t) => [
    enumCheck("qr_orders_status_check", t.status, QR_ORDER_STATUSES),
    check("qr_orders_lines_check", sql`jsonb_typeof(${t.lines}) = 'array'`),
    check("qr_orders_note_check", sql`${t.guestNote} is null or length(${t.guestNote}) <= 200`),
    check(
      "qr_orders_reject_check",
      sql`(${t.status} = 'rejected') = (${t.rejectReason} is not null)`,
    ),
    check("qr_orders_sent_check", sql`(${t.status} = 'sent') = (${t.roundId} is not null)`),
    index("qr_orders_open_idx")
      .on(t.outletId, t.status)
      .where(sql`${t.status} in ('pending', 'queued')`),
    index("qr_orders_order_idx").on(t.orderId),
  ],
);

export const TABLE_CALL_KINDS = ["waiter", "bill"] as const;

/** FR-QR-07: Call waiter and Ask for the bill, until a staff member marks it done. */
export const tableCalls = pgTable(
  "table_calls",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    tableId: uuid()
      .notNull()
      .references(() => diningTables.id),
    /** Null for a call from a table nobody has opened yet. */
    orderId: uuid().references(() => orders.id),
    kind: text().notNull(),
    doneBy: uuid().references(() => users.id),
    doneAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("table_calls_kind_check", t.kind, TABLE_CALL_KINDS),
    // One open call of each kind per table: pressing again doesn't stack them.
    uniqueIndex("table_calls_open_uq")
      .on(t.tableId, t.kind)
      .where(sql`${t.doneAt} is null`),
  ],
);

/**
 * Back-office sessions (decision B1/B2): their own cookie, separate from the POS
 * device sessions. A POS cookie never opens the back office, and the other way round.
 */
export const boSessions = pgTable(
  "bo_sessions",
  {
    id: idColumn(),
    tenantId: tenantId(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    tokenHash: bytea().notNull(),
    csrfHash: bytea().notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("bo_sessions_token_uq").on(t.tokenHash),
    index("bo_sessions_user_idx").on(t.userId),
  ],
);
