import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  char,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { enumCheck, idColumn, money, quantity, rate, tenantId, timestamps } from "./common";
import { customers } from "./floor";
import { taxes } from "./menu";
import { businessDays, orderLines, orders } from "./orders";
import { approvals, devices, outlets, registers, users } from "./org";

/** Bills, payments, refunds, shifts, cash, reports, numbering, idempotency (URS §9, §11, §12, §16). */

export const shifts = pgTable(
  "shifts",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    registerId: uuid()
      .notNull()
      .references(() => registers.id),
    businessDayId: uuid()
      .notNull()
      .references(() => businessDays.id),
    cashierId: uuid()
      .notNull()
      .references(() => users.id),
    /** S-0311 (P2). */
    number: integer().notNull(),
    status: text().notNull().default("open"),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp({ withTimezone: true }),
    expectedFloatMinor: money().notNull(),
    openingFloatMinor: money().notNull(),
    expectedCashMinor: money(),
    countedCashMinor: money(),
    differenceMinor: money(),
    blind: boolean().notNull().default(false),
    closeNote: text(),
    differenceApprovedBy: uuid().references(() => users.id),
    floatLeftMinor: money(),
    /** The counter's shift whose float this one took over; null = float from the safe (owner decision 2026-12-08). */
    previousShiftId: uuid().references((): AnyPgColumn => shifts.id),
    closedBy: uuid().references(() => users.id),
    /** The shift close report as printed (P2), frozen for reprints. */
    closeReport: jsonb(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    enumCheck("shifts_status_check", t.status, ["open", "closed"]),
    uniqueIndex("shifts_one_open_per_register_uq")
      .on(t.registerId)
      .where(sql`${t.status} = 'open'`),
    uniqueIndex("shifts_outlet_number_uq").on(t.outletId, t.number),
    check(
      "shifts_closed_check",
      sql`(${t.status} = 'open' and ${t.closedAt} is null) or (${t.status} = 'closed' and ${t.closedAt} is not null and ${t.countedCashMinor} is not null and ${t.expectedCashMinor} is not null and ${t.differenceMinor} = ${t.countedCashMinor} - ${t.expectedCashMinor})`,
    ),
    check("shifts_float_check", sql`${t.openingFloatMinor} >= 0 and ${t.expectedFloatMinor} >= 0`),
    check(
      "shifts_close_fields_check",
      sql`(${t.status} = 'open') = (${t.floatLeftMinor} is null and ${t.closeReport} is null and ${t.closedBy} is null)`,
    ),
    check("shifts_float_left_check", sql`${t.floatLeftMinor} is null or ${t.floatLeftMinor} >= 0`),
    uniqueIndex("shifts_previous_uq").on(t.previousShiftId),
  ],
);

/** Count by note and coin at open and close (FR-CSH-02); "loose" holds coins entered as one amount. */
export const denominationCounts = pgTable(
  "denomination_counts",
  {
    id: idColumn(),
    tenantId: tenantId(),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    stage: text().notNull(),
    denominationMinor: money(),
    count: integer(),
    looseMinor: money(),
    ...timestamps,
  },
  (t) => [
    enumCheck("denomination_counts_stage_check", t.stage, ["open", "close"]),
    check(
      "denomination_counts_shape_check",
      sql`(${t.denominationMinor} > 0 and ${t.count} >= 0 and ${t.looseMinor} is null) or (${t.denominationMinor} is null and ${t.count} is null and ${t.looseMinor} >= 0)`,
    ),
    uniqueIndex("denomination_counts_uq").on(t.shiftId, t.stage, t.denominationMinor),
  ],
);

export const payoutCategories = pgTable(
  "payout_categories",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    name: text().notNull(),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("payout_categories_outlet_name_uq").on(t.outletId, t.name)],
);

/** Drops, payouts, pay-ins (FR-CSH-04). Append-only. */
export const cashMovements = pgTable(
  "cash_movements",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    kind: text().notNull(),
    amountMinor: money().notNull(),
    payoutCategoryId: uuid().references(() => payoutCategories.id),
    note: text(),
    receiptPath: text(),
    /** True for the "drop the rest to safe" at handover (W12). */
    handover: boolean().notNull().default(false),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id),
    approvedBy: uuid().references(() => users.id),
    approvalId: uuid().references(() => approvals.id),
    clientId: uuid(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    enumCheck("cash_movements_kind_check", t.kind, ["drop", "payout", "pay_in"]),
    check("cash_movements_amount_check", sql`${t.amountMinor} > 0`),
    check(
      "cash_movements_payout_check",
      sql`(${t.kind} = 'payout') = (${t.payoutCategoryId} is not null)`,
    ),
    index("cash_movements_shift_idx").on(t.shiftId),
    check("cash_movements_handover_check", sql`not ${t.handover} or ${t.kind} = 'drop'`),
    uniqueIndex("cash_movements_client_uq")
      .on(t.tenantId, t.clientId)
      .where(sql`${t.clientId} is not null`),
  ],
);

export const PAYMENT_KINDS = ["cash", "non_cash", "credit"] as const;

/** FR-BIL-05, W22. Gift card and loyalty points stay off behind feature flags in Phase 1. */
export const paymentMethods = pgTable(
  "payment_methods",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    code: text().notNull(),
    name: text().notNull(),
    kind: text().notNull(),
    referenceMode: text().notNull().default("none"),
    featureFlag: text(),
    active: boolean().notNull().default(true),
    sort: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("payment_methods_outlet_code_uq").on(t.outletId, t.code),
    enumCheck("payment_methods_kind_check", t.kind, PAYMENT_KINDS),
    enumCheck("payment_methods_reference_check", t.referenceMode, ["none", "last4", "reference"]),
  ],
);

/** Non-cash totals counted at close (FR-CSH-13, W12). */
export const noncashCounts = pgTable(
  "noncash_counts",
  {
    id: idColumn(),
    tenantId: tenantId(),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    methodId: uuid()
      .notNull()
      .references(() => paymentMethods.id),
    expectedMinor: money().notNull(),
    countedMinor: money().notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("noncash_counts_shift_method_uq").on(t.shiftId, t.methodId)],
);

export const BILL_STATUSES = ["open", "paid", "voided", "replaced"] as const;

/**
 * Pre-bills and final bills. Final bill numbers are sequential per register and
 * never reused (FR-BIL-13); a reopened bill is "replaced" and a new number issued.
 */
export const bills = pgTable(
  "bills",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    businessDayId: uuid()
      .notNull()
      .references(() => businessDays.id),
    registerId: uuid().references(() => registers.id),
    shiftId: uuid().references(() => shifts.id),
    kind: text().notNull(),
    /** A-004812; null for pre-bills. */
    number: text(),
    status: text().notNull().default("open"),
    splitPart: integer(),
    guests: integer().notNull().default(0),
    customerId: uuid().references(() => customers.id),
    taxInvoice: boolean().notNull().default(false),
    subtotalMinor: money().notNull(),
    discountMinor: money().notNull(),
    netMinor: money().notNull(),
    serviceChargeMinor: money().notNull(),
    /** Added to the total. */
    exclusiveTaxMinor: money().notNull(),
    /** Already inside the prices; shown on the tax invoice. */
    inclusiveTaxMinor: money().notNull(),
    deliveryChargeMinor: money().notNull(),
    roundingMinor: money().notNull(),
    totalMinor: money().notNull(),
    tipMinor: money()
      .notNull()
      .default(sql`0`),
    replacesBillId: uuid().references((): AnyPgColumn => bills.id),
    issuedBy: uuid()
      .notNull()
      .references(() => users.id),
    paidAt: timestamp({ withTimezone: true }),
    clientId: uuid(),
    ...timestamps,
  },
  (t) => [
    enumCheck("bills_kind_check", t.kind, ["pre_bill", "final"]),
    enumCheck("bills_status_check", t.status, BILL_STATUSES),
    check("bills_number_check", sql`(${t.kind} = 'final') = (${t.number} is not null)`),
    check(
      "bills_total_check",
      sql`${t.totalMinor} = ${t.netMinor} + ${t.serviceChargeMinor} + ${t.exclusiveTaxMinor} + ${t.deliveryChargeMinor} + ${t.roundingMinor}`,
    ),
    check("bills_net_check", sql`${t.netMinor} = ${t.subtotalMinor} - ${t.discountMinor}`),
    check(
      "bills_amounts_check",
      sql`${t.subtotalMinor} >= 0 and ${t.discountMinor} >= 0 and ${t.serviceChargeMinor} >= 0 and ${t.deliveryChargeMinor} >= 0 and ${t.tipMinor} >= 0 and ${t.exclusiveTaxMinor} >= 0 and ${t.inclusiveTaxMinor} >= 0`,
    ),
    check("bills_paid_check", sql`(${t.status} = 'paid') = (${t.paidAt} is not null)`),
    uniqueIndex("bills_register_number_uq")
      .on(t.registerId, t.number)
      .where(sql`${t.number} is not null`),
    uniqueIndex("bills_client_uq")
      .on(t.tenantId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    index("bills_day_idx").on(t.businessDayId),
    index("bills_order_idx").on(t.orderId),
  ],
);

/** Line amounts as computed by the totals engine (@pos/core/pricing). */
export const billLines = pgTable(
  "bill_lines",
  {
    id: idColumn(),
    tenantId: tenantId(),
    billId: uuid()
      .notNull()
      .references(() => bills.id),
    orderLineId: uuid()
      .notNull()
      .references(() => orderLines.id),
    name: text().notNull(),
    quantity: quantity().notNull(),
    unitPriceMinor: money().notNull(),
    grossMinor: money().notNull(),
    discountMinor: money().notNull(),
    netMinor: money().notNull(),
    serviceChargeMinor: money().notNull(),
    taxMinor: money().notNull(),
    /** The inclusive taxes inside this line's net, so income by category excludes them (URS §17). */
    inclusiveTaxMinor: money()
      .notNull()
      .default(sql`0`),
    /** Every tax on this line by tax id, as minor-unit strings, for returns (migration 0012). */
    taxDetail: jsonb(),
    reportGroup: text().notNull(),
    ...timestamps,
  },
  (t) => [
    check("bill_lines_net_check", sql`${t.netMinor} = ${t.grossMinor} - ${t.discountMinor}`),
    check("bill_lines_qty_check", sql`${t.quantity} > 0`),
    index("bill_lines_bill_idx").on(t.billId),
  ],
);

export const billTaxes = pgTable(
  "bill_taxes",
  {
    id: idColumn(),
    tenantId: tenantId(),
    billId: uuid()
      .notNull()
      .references(() => bills.id),
    taxId: uuid()
      .notNull()
      .references(() => taxes.id),
    name: text().notNull(),
    ratePercent: rate().notNull(),
    inclusive: boolean().notNull(),
    baseMinor: money().notNull(),
    amountMinor: money().notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("bill_taxes_bill_tax_uq").on(t.billId, t.taxId)],
);

/** Payments recorded, not processed (CLAUDE.md rule 7): last 4 digits only. Append-only. */
export const payments = pgTable(
  "payments",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    billId: uuid()
      .notNull()
      .references(() => bills.id),
    shiftId: uuid().references(() => shifts.id),
    methodId: uuid()
      .notNull()
      .references(() => paymentMethods.id),
    /** Applied to the bill (cash: tendered − change). */
    amountMinor: money().notNull(),
    tenderedMinor: money().notNull(),
    changeMinor: money()
      .notNull()
      .default(sql`0`),
    tipMinor: money()
      .notNull()
      .default(sql`0`),
    reference: text(),
    cardLast4: char({ length: 4 }),
    takenBy: uuid()
      .notNull()
      .references(() => users.id),
    clientId: uuid(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    check(
      "payments_amounts_check",
      sql`${t.amountMinor} >= 0 and ${t.changeMinor} >= 0 and ${t.tipMinor} >= 0 and ${t.tenderedMinor} = ${t.amountMinor} + ${t.changeMinor} + ${t.tipMinor}`,
    ),
    check("payments_last4_check", sql`${t.cardLast4} is null or ${t.cardLast4} ~ '^[0-9]{4}$'`),
    check("payments_reference_check", sql`${t.reference} is null or length(${t.reference}) <= 64`),
    uniqueIndex("payments_client_uq")
      .on(t.tenantId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    index("payments_bill_idx").on(t.billId),
    index("payments_shift_idx").on(t.shiftId),
  ],
);

/** Tips per waiter, not sales (FR-BIL-11). */
export const tips = pgTable(
  "tips",
  {
    id: idColumn(),
    tenantId: tenantId(),
    billId: uuid()
      .notNull()
      .references(() => bills.id),
    paymentId: uuid()
      .notNull()
      .references(() => payments.id),
    waiterId: uuid().references(() => users.id),
    amountMinor: money().notNull(),
    ...timestamps,
  },
  (t) => [
    check("tips_amount_check", sql`${t.amountMinor} > 0`),
    index("tips_bill_idx").on(t.billId),
  ],
);

/** FR-VOID-04: refunds come out of the current shift. */
export const refunds = pgTable(
  "refunds",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    billId: uuid()
      .notNull()
      .references(() => bills.id),
    businessDayId: uuid()
      .notNull()
      .references(() => businessDays.id),
    shiftId: uuid().references(() => shifts.id),
    methodId: uuid()
      .notNull()
      .references(() => paymentMethods.id),
    amountMinor: money().notNull(),
    /** The delivery charge given back with the last return of a delivery bill. */
    deliveryMinor: money()
      .notNull()
      .default(sql`0`),
    reasonCode: text().notNull(),
    reasonNote: text(),
    /** Recorded, not processed (CLAUDE.md rule 7). */
    cardLast4: char({ length: 4 }),
    reference: text(),
    /** The client's id for the return: a retry never refunds twice (rule 8). */
    clientId: uuid(),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id),
    approvedBy: uuid().references(() => users.id),
    approvalId: uuid().references(() => approvals.id),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    check("refunds_amount_check", sql`${t.amountMinor} > 0`),
    check("refunds_delivery_check", sql`${t.deliveryMinor} >= 0`),
    check("refunds_last4_check", sql`${t.cardLast4} is null or ${t.cardLast4} ~ '^[0-9]{4}$'`),
    check("refunds_reference_check", sql`${t.reference} is null or length(${t.reference}) <= 64`),
    uniqueIndex("refunds_client_uq")
      .on(t.tenantId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    index("refunds_day_idx").on(t.businessDayId),
    index("refunds_bill_idx").on(t.billId),
    index("refunds_shift_idx").on(t.shiftId),
  ],
);

/** The refunded share of each bill line, for reversing journals (owner decision 2026-12-08). */
export const refundLines = pgTable(
  "refund_lines",
  {
    id: idColumn(),
    tenantId: tenantId(),
    refundId: uuid()
      .notNull()
      .references(() => refunds.id),
    billLineId: uuid()
      .notNull()
      .references(() => billLines.id),
    quantity: quantity().notNull(),
    netMinor: money().notNull(),
    serviceChargeMinor: money().notNull(),
    taxMinor: jsonb().notNull(),
    roundingMinor: money()
      .notNull()
      .default(sql`0`),
    ...timestamps,
  },
  (t) => [
    check("refund_lines_qty_check", sql`${t.quantity} > 0`),
    index("refund_lines_bill_line_idx").on(t.billLineId),
  ],
);

/** X reports (FR-CSH-08): changes nothing, frozen for reprint. */
export const xReports = pgTable(
  "x_reports",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    number: integer().notNull(),
    data: jsonb().notNull(),
    printedBy: uuid()
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("x_reports_outlet_number_uq").on(t.outletId, t.number)],
);

/** Z reports Z-0001… (FR-CSH-10); cannot be undone. Append-only. */
export const zReports = pgTable(
  "z_reports",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    businessDayId: uuid()
      .notNull()
      .references(() => businessDays.id),
    number: integer().notNull(),
    data: jsonb().notNull(),
    journalEntryId: uuid(),
    createdByUser: uuid()
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("z_reports_outlet_number_uq").on(t.outletId, t.number),
    uniqueIndex("z_reports_day_uq").on(t.businessDayId),
  ],
);

/**
 * Gap-free counters (bills per register, orders per day, Z/X/shift per outlet).
 * Allocated with app_next_number() under a row lock.
 */
export const numberSequences = pgTable(
  "number_sequences",
  {
    id: idColumn(),
    tenantId: tenantId(),
    scopeId: uuid().notNull(),
    key: text().notNull(),
    nextValue: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("number_sequences_tenant_scope_key_uq").on(t.tenantId, t.scopeId, t.key),
    check("number_sequences_next_check", sql`${t.nextValue} > 0`),
  ],
);

/** Offline number blocks per terminal (FR-OFF-03). */
export const numberBlocks = pgTable(
  "number_blocks",
  {
    id: idColumn(),
    tenantId: tenantId(),
    scopeId: uuid().notNull(),
    key: text().notNull(),
    deviceId: uuid()
      .notNull()
      .references(() => devices.id),
    rangeStart: integer().notNull(),
    rangeEnd: integer().notNull(),
    exhaustedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check(
      "number_blocks_range_check",
      sql`${t.rangeStart} > 0 and ${t.rangeEnd} >= ${t.rangeStart}`,
    ),
    index("number_blocks_scope_idx").on(t.scopeId, t.key),
  ],
);

/** Idempotent POS writes (CLAUDE.md rule 8). */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: idColumn(),
    tenantId: tenantId(),
    key: text().notNull(),
    deviceId: uuid().references(() => devices.id),
    route: text().notNull(),
    requestHash: text().notNull(),
    statusCode: integer(),
    response: jsonb(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("idempotency_keys_tenant_key_uq").on(t.tenantId, t.key),
    check("idempotency_keys_key_check", sql`length(${t.key}) between 8 and 128`),
    index("idempotency_keys_expires_idx").on(t.expiresAt),
  ],
);
