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
import { enumCheck, idColumn, money, quantity, tenantId, timestamps } from "./common";
import { customers, diningTables } from "./floor";
import { addonOptions, courses, menuItems, priceLists, taxGroups } from "./menu";
import { approvals, outlets, stations, users } from "./org";

/** Business days, orders, rounds, lines, kitchen tickets, voids, discounts (URS §6, §7, §11, §12). */

/** A business day ends only at the Z report and may run past midnight (FR-CSH-12, NFR-09). */
export const businessDays = pgTable(
  "business_days",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    businessDate: date().notNull(),
    status: text().notNull().default("open"),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("business_days_status_check", t.status, ["open", "closed"]),
    uniqueIndex("business_days_one_open_uq")
      .on(t.outletId)
      .where(sql`${t.status} = 'open'`),
    uniqueIndex("business_days_outlet_date_uq").on(t.outletId, t.businessDate),
    check(
      "business_days_closed_check",
      sql`(${t.status} = 'closed') = (${t.closedAt} is not null)`,
    ),
  ],
);

/** "merged": its lines moved onto another order (transfer / merge tables, FR-TBL-07, -09). */
export const ORDER_STATUSES = ["open", "bill_printed", "paid", "voided", "merged"] as const;
export const FULFILMENT_STATUSES = [
  "new",
  "preparing",
  "ready",
  "collected",
  "out_for_delivery",
  "done",
] as const;

export const orders = pgTable(
  "orders",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    businessDayId: uuid()
      .notNull()
      .references(() => businessDays.id),
    /** Per business day (FR-ORD-15). */
    number: integer().notNull(),
    type: text().notNull(),
    status: text().notNull().default("open"),
    /** Takeaway and delivery flow (FR-ORD-13). */
    fulfilmentStatus: text(),
    tableId: uuid().references((): AnyPgColumn => diningTables.id),
    guests: integer(),
    waiterId: uuid().references(() => users.id),
    customerId: uuid().references(() => customers.id),
    customerName: text(),
    customerPhone: text(),
    customerNote: text(),
    internalNote: text(),
    priceListId: uuid().references(() => priceLists.id),
    deliveryAddress: text(),
    deliveryChargeMinor: money()
      .notNull()
      .default(sql`0`),
    readyAt: timestamp({ withTimezone: true }),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    mergedIntoOrderId: uuid().references((): AnyPgColumn => orders.id),
    voidedBy: uuid().references(() => users.id),
    /** Client UUID for offline-created orders (idempotent sync, FR-OFF-02). */
    clientId: uuid(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    enumCheck("orders_type_check", t.type, ["dine_in", "takeaway", "delivery"]),
    enumCheck("orders_status_check", t.status, ORDER_STATUSES),
    check(
      "orders_fulfilment_check",
      sql`(${t.type} = 'dine_in' and ${t.fulfilmentStatus} is null) or (${t.type} <> 'dine_in' and ${t.fulfilmentStatus} in ('new','preparing','ready','collected','out_for_delivery','done'))`,
    ),
    check("orders_dine_in_table_check", sql`${t.type} <> 'dine_in' or ${t.tableId} is not null`),
    check(
      "orders_delivery_check",
      sql`${t.type} <> 'delivery' or (${t.customerPhone} is not null and ${t.deliveryAddress} is not null)`,
    ),
    // Takeaway needs no name (owner 2026-12-08: it goes by its order number); delivery does.
    check(
      "orders_delivery_customer_check",
      sql`${t.type} <> 'delivery' or ${t.customerName} is not null`,
    ),
    check("orders_guests_check", sql`${t.guests} is null or ${t.guests} >= 0`),
    check("orders_delivery_charge_check", sql`${t.deliveryChargeMinor} >= 0`),
    check("orders_version_check", sql`${t.version} > 0`),
    uniqueIndex("orders_day_number_uq").on(t.businessDayId, t.number),
    uniqueIndex("orders_client_uq")
      .on(t.tenantId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    index("orders_outlet_status_idx").on(t.outletId, t.status),
  ],
);

/** Round 1, 2, 3… on a running table (FR-ORD-03). */
export const orderRounds = pgTable(
  "order_rounds",
  {
    id: idColumn(),
    tenantId: tenantId(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    number: integer().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /**
     * The staff member who sent it. A QR round that skipped approval is credited
     * to the waiter who approved the seating's first QR order (P2-QR).
     */
    sentBy: uuid()
      .notNull()
      .references(() => users.id),
    /** staff (POS) or qr (a guest's QR order). */
    source: text().notNull().default("staff"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("order_rounds_order_number_uq").on(t.orderId, t.number),
    enumCheck("order_rounds_source_check", t.source, ["staff", "qr"]),
  ],
);

export const LINE_STATUSES = ["pending", "held", "sent", "voided"] as const;

export const orderLines = pgTable(
  "order_lines",
  {
    id: idColumn(),
    tenantId: tenantId(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    roundId: uuid().references(() => orderRounds.id),
    /** Null for an open item (FR-ORD-23). */
    itemId: uuid().references(() => menuItems.id),
    /** Combo component lines point to their combo line (FR-ORD-05). */
    parentLineId: uuid().references((): AnyPgColumn => orderLines.id),
    name: text().notNull(),
    ticketName: text().notNull(),
    /** Null = no ticket (open items "No ticket"). */
    stationId: uuid().references(() => stations.id),
    courseId: uuid().references(() => courses.id),
    taxGroupId: uuid()
      .notNull()
      .references(() => taxGroups.id),
    reportGroup: text().notNull(),
    seat: integer(),
    quantity: quantity().notNull(),
    /** Unit price including add-ons and combo extras. */
    unitPriceMinor: money().notNull(),
    status: text().notNull().default("pending"),
    note: text(),
    internalNote: text(),
    discountKind: text(),
    discountValue: text(),
    discountReason: text(),
    discountApprovalId: uuid().references(() => approvals.id),
    isOpenItem: boolean().notNull().default(false),
    priceOverridden: boolean().notNull().default(false),
    approvalId: uuid().references(() => approvals.id),
    addedBy: uuid()
      .notNull()
      .references(() => users.id),
    sentAt: timestamp({ withTimezone: true }),
    sort: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    enumCheck("order_lines_status_check", t.status, LINE_STATUSES),
    check("order_lines_qty_check", sql`${t.quantity} > 0`),
    check("order_lines_price_check", sql`${t.unitPriceMinor} >= 0`),
    check("order_lines_seat_check", sql`${t.seat} is null or ${t.seat} > 0`),
    check("order_lines_open_item_check", sql`${t.isOpenItem} = (${t.itemId} is null)`),
    check("order_lines_sent_check", sql`${t.status} not in ('sent') or ${t.sentAt} is not null`),
    check(
      "order_lines_discount_check",
      sql`(${t.discountKind} is null and ${t.discountValue} is null) or (${t.discountKind} in ('percent','amount') and ${t.discountValue} is not null)`,
    ),
    index("order_lines_order_idx").on(t.orderId),
  ],
);

export const orderLineAddons = pgTable(
  "order_line_addons",
  {
    id: idColumn(),
    tenantId: tenantId(),
    lineId: uuid()
      .notNull()
      .references(() => orderLines.id),
    optionId: uuid().references(() => addonOptions.id),
    groupName: text().notNull(),
    name: text().notNull(),
    priceMinor: money().notNull(),
    ...timestamps,
  },
  (t) => [
    check("order_line_addons_price_check", sql`${t.priceMinor} >= 0`),
    index("order_line_addons_line_idx").on(t.lineId),
  ],
);

export const TICKET_KINDS = ["new", "addon", "cancel", "moved"] as const;
export const TICKET_STATUSES = ["new", "cooking", "ready", "completed"] as const;

/** One ticket and KDS card per order, round and station (FR-KIT-01, -02, -05, -06). */
export const kitchenTickets = pgTable(
  "kitchen_tickets",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    stationId: uuid()
      .notNull()
      .references(() => stations.id),
    roundId: uuid().references(() => orderRounds.id),
    kind: text().notNull(),
    status: text().notNull().default("new"),
    tableLabel: text().notNull(),
    acceptedBy: uuid().references(() => users.id),
    acceptedAt: timestamp({ withTimezone: true }),
    estimateMin: integer(),
    readyAt: timestamp({ withTimezone: true }),
    servedBy: uuid().references(() => users.id),
    completedAt: timestamp({ withTimezone: true }),
    recalledAt: timestamp({ withTimezone: true }),
    alertedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    enumCheck("kitchen_tickets_kind_check", t.kind, TICKET_KINDS),
    enumCheck("kitchen_tickets_status_check", t.status, TICKET_STATUSES),
    check("kitchen_tickets_estimate_check", sql`${t.estimateMin} is null or ${t.estimateMin} > 0`),
    check(
      "kitchen_tickets_accept_check",
      sql`${t.status} = 'new' or ${t.kind} in ('cancel','moved') or ${t.acceptedAt} is not null`,
    ),
    index("kitchen_tickets_station_status_idx").on(t.stationId, t.status),
    index("kitchen_tickets_order_idx").on(t.orderId),
  ],
);

export const kitchenTicketLines = pgTable(
  "kitchen_ticket_lines",
  {
    id: idColumn(),
    tenantId: tenantId(),
    ticketId: uuid()
      .notNull()
      .references(() => kitchenTickets.id),
    orderLineId: uuid()
      .notNull()
      .references(() => orderLines.id),
    quantity: quantity().notNull(),
    status: text().notNull().default("pending"),
    doneAt: timestamp({ withTimezone: true }),
    rejectedReason: text(),
    ...timestamps,
  },
  (t) => [
    enumCheck("kitchen_ticket_lines_status_check", t.status, [
      "pending",
      "done",
      "rejected",
      "voided",
    ]),
    check("kitchen_ticket_lines_qty_check", sql`${t.quantity} > 0`),
    index("kitchen_ticket_lines_ticket_idx").on(t.ticketId),
  ],
);

/** FR-VOID-01, -02: item, quantity, value, reason, who asked, who approved, whether made. */
export const voids = pgTable(
  "voids",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    businessDayId: uuid()
      .notNull()
      .references(() => businessDays.id),
    orderLineId: uuid()
      .notNull()
      .references(() => orderLines.id),
    quantity: quantity().notNull(),
    valueMinor: money().notNull(),
    reasonCode: text().notNull(),
    reasonNote: text(),
    /** "Was it already made?" (W6); drives wastage in the inventory phase (FR-INT-05). */
    made: boolean().notNull(),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id),
    approvedBy: uuid().references(() => users.id),
    approvalId: uuid().references(() => approvals.id),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    check("voids_qty_check", sql`${t.quantity} > 0 and ${t.valueMinor} >= 0`),
    index("voids_day_idx").on(t.businessDayId),
  ],
);

/** Manual discounts on a line or the bill (FR-PRM-03); reason from a list, approver when above the limit. */
export const discounts = pgTable(
  "discounts",
  {
    id: idColumn(),
    tenantId: tenantId(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    orderLineId: uuid().references(() => orderLines.id),
    kind: text().notNull(),
    value: text().notNull(),
    reasonCode: text().notNull(),
    appliedBy: uuid()
      .notNull()
      .references(() => users.id),
    approvedBy: uuid().references(() => users.id),
    approvalId: uuid().references(() => approvals.id),
    removedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("discounts_kind_check", t.kind, ["percent", "amount"]),
    uniqueIndex("discounts_one_bill_discount_uq")
      .on(t.orderId)
      .where(sql`${t.orderLineId} is null and ${t.removedAt} is null`),
  ],
);
