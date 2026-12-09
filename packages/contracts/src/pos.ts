import { z } from "zod";
import type { OrderKitchenStatus, OrderKitchenView } from "./kds";

/**
 * POS order and payment contracts (docs/plans/POS1.md; URS §6, §9, §11).
 * Money crosses the wire as minor units in a whole-number string; quantities
 * as decimal strings with up to 3 places (CLAUDE.md rules 1 and 2). The client
 * sends ids, quantities and notes only: every price is read on the server.
 */

const uuid = z.uuid();
export const minorString = z.string().regex(/^\d{1,15}$/, "minor units as a whole number");
export const quantityString = z
  .string()
  .regex(/^\d{1,6}(\.\d{1,3})?$/, "quantity with up to 3 decimals")
  .refine((q) => Number(q) > 0, "quantity must be positive");

export const orderTypes = ["dine_in", "takeaway", "delivery"] as const;
export type OrderType = (typeof orderTypes)[number];

// ── Menu (GET /api/pos/menu) ───────────────────────────────────────────────

export interface MenuAddonOption {
  id: string;
  name: string;
  priceMinor: string;
}
export interface MenuAddonGroup {
  id: string;
  name: string;
  required: boolean;
  minChoices: number;
  maxChoices: number;
  options: MenuAddonOption[];
}
export interface MenuItem {
  id: string;
  categoryId: string;
  code: string;
  name: string;
  /** Price per order type (price list for the type, else the item price). */
  prices: Record<OrderType, string>;
  available: Record<OrderType, boolean>;
  taxGroupId: string;
  soldOut: boolean;
  addonGroupIds: string[];
  /** FR-ORD-05: a combo has a fixed price and choice groups (see PosMenu.combos). */
  isCombo: boolean;
}
export interface ComboGroupInfo {
  id: string;
  name: string;
  minChoices: number;
  maxChoices: number;
  choices: { itemId: string; name: string; extraMinor: string }[];
}
export interface MenuCategory {
  id: string;
  name: string;
  colour: string | null;
  /** The stall (station) whose menu this is (owner 2026-12-10). */
  stationId: string | null;
}
export interface PaymentMethodInfo {
  id: string;
  code: string;
  name: string;
  kind: "cash" | "non_cash";
  referenceMode: "none" | "last4" | "reference";
}
/** The totals engine config in wire form (strings for bigints). */
export interface TotalsConfigWire {
  serviceCharge: { ratePercent: string; orderTypes: OrderType[] } | null;
  taxes: {
    id: string;
    name: string;
    ratePercent: string;
    inclusive: boolean;
    taxGroupIds: string[];
  }[];
  roundingIncrementMinor: string;
}
export interface PosMenu {
  outlet: { id: string; name: string };
  categories: MenuCategory[];
  items: MenuItem[];
  addonGroups: MenuAddonGroup[];
  paymentMethods: PaymentMethodInfo[];
  totals: TotalsConfigWire;
  quickCash: { exact: boolean; notesMinor: string[] };
  delivery: {
    mode: "fixed" | "zone";
    chargeMinor: string;
    zones: { name: string; chargeMinor: string }[];
  };
  voidReasons: string[];
  discountReasons: string[];
  /** Reasons for returning a paid bill (URS §11). */
  refundReasons: string[];
  /** Combo choice groups by combo item id (FR-ORD-05). */
  combos: Record<string, ComboGroupInfo[]>;
  /** Stalls (owner 2026-12-10): the POS filters the menu by them; open items pick one (FR-ORD-23). */
  stations: { id: string; name: string }[];
  taxGroups: { id: string; name: string }[];
  /** FR-PRM-01: lists that can be picked on an order. */
  priceLists: { id: string; name: string }[];
}

// ── Tables (GET /api/pos/tables) ───────────────────────────────────────────

export interface PosTable {
  id: string;
  name: string;
  seats: number;
  status: "free" | "occupied" | "bill_printed";
  currentOrderId: string | null;
  /** Grid geometry for the floor plan (FR-TBL-01, -02). */
  shape: "square" | "round" | "oval" | "long";
  x: number;
  y: number;
  w: number;
  h: number;
  /** The running order on the table (FR-TBL-05). */
  order: {
    number: number;
    totalMinor: string;
    guests: number | null;
    waiterId: string | null;
    waiterName: string | null;
    openedAt: string;
    /** FR-KIT-13: Waiting, Cooking, Ready or Served, shown on the table (M6). */
    kitchen: OrderKitchenStatus | null;
    /** Stations with food ready to go out (Finish pressed, not yet Served). */
    kitchenReady: string[];
  } | null;
  /** Joined to another table's order (FR-TBL-09): that table's name. */
  linkedTo: string | null;
}
export interface PosArea {
  id: string;
  name: string;
  gridW: number;
  gridH: number;
  tables: PosTable[];
}

/** FR-TBL-07: move the whole order to another table; an occupied table's order absorbs it. */
export const transferSchema = z.object({
  version: z.number().int().positive(),
  tableId: uuid,
});
/** FR-TBL-08: move lines to another table (its order, or a new one). */
export const moveLinesSchema = z.object({
  version: z.number().int().positive(),
  lineIds: z.array(uuid).min(1).max(100),
  tableId: uuid,
});
/** FR-TBL-09: join other tables to this order. */
export const mergeTablesSchema = z.object({
  version: z.number().int().positive(),
  tableIds: z.array(uuid).min(1).max(10),
});
/** FR-TBL-10: free a table opened by mistake (nothing left on it). */
export const releaseSchema = z.object({ version: z.number().int().positive() });

// ── Orders ─────────────────────────────────────────────────────────────────

/** FR-ORD-23: something not on the menu. Station null = no ticket. */
export const openItemSchema = z.object({
  name: z.string().trim().min(1).max(60),
  priceMinor: minorString,
  stationId: uuid.nullable(),
  taxGroupId: uuid,
});
export type OpenItemInput = z.input<typeof openItemSchema>;

export const lineInputSchema = z
  .object({
    /** Client-generated UUIDv7: a retried send never adds the line twice. */
    id: uuid,
    /** A menu item, or `open` for an open item. */
    itemId: uuid.optional(),
    open: openItemSchema.optional(),
    quantity: quantityString,
    addonOptionIds: z.array(uuid).max(20).default([]),
    /** Combo: the chosen item per choice (FR-ORD-05). */
    comboItemIds: z.array(uuid).max(12).default([]),
    note: z.string().trim().max(140).optional(),
  })
  .refine((l) => (l.itemId === undefined) !== (l.open === undefined), {
    message: "A line is either a menu item or an open item",
  });
export type LineInput = z.input<typeof lineInputSchema>;

export const createOrderSchema = z
  .object({
    /** Client UUIDv7, the idempotency key for the order (CLAUDE.md rule 8). */
    clientId: uuid,
    type: z.enum(orderTypes),
    tableId: uuid.optional(),
    guests: z.number().int().min(1).max(99).optional(),
    customerName: z.string().trim().min(1).max(80).optional(),
    customerPhone: z
      .string()
      .trim()
      .regex(/^[0-9+ ]{7,20}$/, "a phone number")
      .optional(),
    deliveryAddress: z.string().trim().min(3).max(200).optional(),
    deliveryZone: z.string().trim().max(60).optional(),
    priceListId: uuid.optional(),
    lines: z.array(lineInputSchema).min(1).max(100),
  })
  .superRefine((v, ctx) => {
    if (v.type === "dine_in" && !v.tableId)
      ctx.addIssue({ code: "custom", path: ["tableId"], message: "Choose a table" });
    // Takeaway goes by its order number; a name is optional (owner 2026-12-08).
    if (v.type === "delivery" && !v.customerName)
      ctx.addIssue({
        code: "custom",
        path: ["customerName"],
        message: "Enter the customer's name",
      });
    if (v.type === "delivery" && (!v.customerPhone || !v.deliveryAddress))
      ctx.addIssue({
        code: "custom",
        path: ["deliveryAddress"],
        message: "Delivery needs a phone number and an address",
      });
  });
export type CreateOrder = z.input<typeof createOrderSchema>;

export const addLinesSchema = z.object({
  version: z.number().int().positive(),
  lines: z.array(lineInputSchema).min(1).max(100),
});

export const voidLineSchema = z.object({
  version: z.number().int().positive(),
  lineId: uuid,
  reason: z.string().trim().min(1).max(80),
  /** "Was it already made?" (W6, FR-VOID-01). */
  made: z.boolean(),
});

export const voidOrderSchema = z.object({
  version: z.number().int().positive(),
  reason: z.string().trim().min(1).max(80),
  /** Whether the sent food was already made (applies to every line voided with the order). */
  made: z.boolean(),
});

export const discountValueSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("percent"),
    value: z
      .string()
      .regex(/^\d{1,3}(\.\d{1,2})?$/)
      .refine((v) => Number(v) > 0 && Number(v) <= 100, "between 0 and 100%"),
  }),
  z.object({
    kind: z.literal("amount"),
    value: minorString.refine((v) => v !== "0", "more than 0"),
  }),
]);

/** FR-PRM-03: on a line (lineId) or the whole bill; `discount: null` removes it. */
export const discountSchema = z.object({
  version: z.number().int().positive(),
  lineId: uuid.nullable(),
  discount: discountValueSchema.nullable(),
  reason: z.string().trim().min(1).max(80),
});
export type DiscountInput = z.input<typeof discountSchema>;

/** FR-ORD-02: a line's price (needs order.price_change). */
export const linePriceSchema = z.object({
  version: z.number().int().positive(),
  lineId: uuid,
  unitPriceMinor: minorString,
  reason: z.string().trim().min(1).max(80),
});

/** FR-PRM-01: pick a price list (null = the automatic one); lines are repriced. */
export const priceListSchema = z.object({
  version: z.number().int().positive(),
  priceListId: uuid.nullable(),
});

/** FR-BIL-01: print the guest bill ("Not a receipt"). */
export const prebillSchema = z.object({ version: z.number().int().positive() });

/** FR-BIL-02, -03: split by items (part quantities per line) or equally by N. */
export const splitSchema = z.discriminatedUnion("mode", [
  z.object({
    version: z.number().int().positive(),
    mode: z.literal("items"),
    parts: z.number().int().min(2).max(20),
    assignments: z
      .array(
        z.object({ lineId: uuid, part: z.number().int().min(0).max(19), quantity: quantityString }),
      )
      .min(1)
      .max(400),
  }),
  z.object({
    version: z.number().int().positive(),
    mode: z.literal("equal"),
    parts: z.number().int().min(2).max(20),
  }),
]);
export type SplitInput = z.input<typeof splitSchema>;

export const unsplitSchema = z.object({ version: z.number().int().positive() });

export const tenderSchema = z.object({
  methodId: uuid,
  /** What the customer handed over with this method. */
  amountMinor: minorString,
  /** Card: the last 4 digits only (CLAUDE.md rule 7). */
  cardLast4: z
    .string()
    .regex(/^\d{4}$/, "the last 4 digits")
    .optional(),
  reference: z.string().trim().min(1).max(64).optional(),
});
export type TenderInput = z.input<typeof tenderSchema>;

export const paySchema = z.object({
  version: z.number().int().positive(),
  /** Client UUIDv7 for the bill: a retried payment returns the same bill. */
  clientId: uuid,
  /** A split part to pay (FR-BIL-02, -03); without it the whole order is paid. */
  billId: uuid.optional(),
  tenders: z.array(tenderSchema).min(1).max(8),
});
export type PayInput = z.input<typeof paySchema>;

export interface OrderLineView {
  id: string;
  itemId: string | null;
  name: string;
  quantity: string;
  unitPriceMinor: string;
  grossMinor: string;
  taxGroupId: string;
  addons: { name: string; priceMinor: string }[];
  note: string | null;
  status: "pending" | "held" | "sent" | "voided";
  roundNumber: number | null;
  /** Combo components point to their combo line. */
  parentLineId: string | null;
  isOpenItem: boolean;
  priceOverridden: boolean;
  discount: { kind: "percent" | "amount"; value: string; reason: string } | null;
  /** Line discount plus its share of the bill discount. */
  discountMinor: string;
  /** This line's own discount only (the cart shows gross struck through, then gross − this). */
  lineDiscountMinor: string;
  seat: number | null;
  courseName: string | null;
  /** FR-KIT-15: the station rejected this line, with its reason; void it with the manager PIN. */
  kitchenRejected: string | null;
}

export interface TotalsView {
  subtotalMinor: string;
  discountMinor: string;
  lineDiscountMinor: string;
  billDiscountMinor: string;
  serviceChargeMinor: string;
  taxes: { id: string; name: string; inclusive: boolean; amountMinor: string }[];
  exclusiveTaxMinor: string;
  deliveryChargeMinor: string;
  roundingMinor: string;
  totalMinor: string;
}

export interface OrderView {
  id: string;
  number: number;
  type: OrderType;
  status: "open" | "bill_printed" | "paid" | "voided" | "merged";
  version: number;
  table: { id: string; name: string } | null;
  guests: number | null;
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  openedAt: string;
  openedBy: string | null;
  lines: OrderLineView[];
  totals: TotalsView;
  billDiscount: { kind: "percent" | "amount"; value: string; reason: string } | null;
  priceList: { id: string; name: string } | null;
  /** Tables joined to this order (FR-TBL-09). */
  linkedTables: { id: string; name: string }[];
  /** FR-BIL-01: a pre-bill was printed for the current state of the order. */
  preBillPrinted: boolean;
  /** FR-BIL-02, -03: the parts of a split bill, each paid on its own. */
  splits: SplitPartView[];
  /** FR-KIT-13: what the kitchen and bar are doing with it (docs/plans/M6.md). */
  kitchen: OrderKitchenView;
}

export interface SplitPartView {
  billId: string;
  part: number;
  totalMinor: string;
  status: "open" | "paid";
  number: string | null;
  lines: { name: string; quantity: string; grossMinor: string }[];
}

export interface OpenOrderSummary {
  id: string;
  number: number;
  type: OrderType;
  label: string;
  totalMinor: string;
  openedAt: string;
  version: number;
  /** FR-KIT-13: New (not accepted), Cooking, Ready or Served, for the Open orders badge. */
  kitchen: OrderKitchenStatus | null;
  /** Stations with food ready to go out; the POS repeats a toast every minute (owner 2026-12-10). */
  kitchenReady: string[];
}

export interface ReceiptView {
  billId: string;
  /** "pre_bill" prints as "Not a receipt" (FR-BIL-01). */
  kind: "pre_bill" | "final";
  /** Null until the bill is paid. */
  number: string | null;
  /** 1-based part of a split bill, and how many parts. */
  splitPart: number | null;
  splitOf: number | null;
  orderNumber: number;
  type: OrderType;
  label: string;
  outlet: { name: string; address: string | null; phone: string | null; footer: string | null };
  register: string | null;
  cashier: string;
  paidAt: string | null;
  lines: {
    name: string;
    quantity: string;
    unitPriceMinor: string;
    grossMinor: string;
    addons: string[];
  }[];
  totals: TotalsView;
  payments: {
    method: string;
    amountMinor: string;
    tenderedMinor: string;
    changeMinor: string;
    cardLast4: string | null;
    reference: string | null;
  }[];
  changeMinor: string;
}

// ── Returns of paid bills (docs/plans/RET1.md; URS §11, FR-VOID-04) ─────────

export const returnSchema = z.object({
  /** Client UUIDv7 for the return: a retry never refunds twice (CLAUDE.md rule 8). */
  clientId: uuid,
  /** Top-level bill lines and how many of each go back; a combo's parts follow it. */
  lines: z
    .array(z.object({ billLineId: uuid, quantity: quantityString }))
    .min(1)
    .max(100),
  /** How the money goes back (recorded, not processed: rule 7). */
  methodId: uuid,
  reason: z.string().trim().min(1).max(80),
  cardLast4: z
    .string()
    .regex(/^\d{4}$/, "the last 4 digits")
    .optional(),
  reference: z.string().trim().min(1).max(64).optional(),
});
export type ReturnInput = z.input<typeof returnSchema>;

/** A paid bill in the Returns list. */
export interface PaidBillSummary {
  billId: string;
  number: string;
  orderNumber: number;
  type: OrderType;
  label: string;
  paidAt: string;
  totalMinor: string;
  refundedMinor: string;
}

/** A return as printed on the refund slip. */
export interface RefundSlipView {
  refundId: string;
  billNumber: string;
  orderNumber: number;
  label: string;
  outlet: { name: string; address: string | null; phone: string | null };
  at: string;
  method: string;
  amountMinor: string;
  cardLast4: string | null;
  reference: string | null;
  reason: string;
  requestedBy: string;
  approvedBy: string | null;
  lines: { name: string; quantity: string; amountMinor: string }[];
  serviceChargeMinor: string;
  taxes: { name: string; amountMinor: string }[];
  deliveryMinor: string;
  roundingMinor: string;
}

/** A paid bill opened for a return: what is left, in the shape @pos/core/refund needs. */
export interface ReturnableBillView {
  billId: string;
  number: string;
  orderNumber: number;
  label: string;
  paidAt: string;
  totalMinor: string;
  refundedMinor: string;
  /** Why this bill can't be returned here, or null. */
  blocked: string | null;
  lines: {
    id: string;
    parentId: string | null;
    name: string;
    quantity: string;
    refundedQuantity: string;
    unitPriceMinor: string;
    netMinor: string;
    serviceChargeMinor: string;
    taxMinor: Record<string, string>;
    reportGroup: string;
    addons: string[];
  }[];
  inclusiveTaxIds: string[];
  deliveryChargeMinor: string;
  roundingMinor: string;
  /** How the bill was paid, so the refund can default to it. */
  paidWith: { methodId: string; method: string; amountMinor: string }[];
  returns: RefundSlipView[];
}
