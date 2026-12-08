import { z } from "zod";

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
  /** Combo choice groups by combo item id (FR-ORD-05). */
  combos: Record<string, ComboGroupInfo[]>;
  /** For open items (FR-ORD-23). */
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
}
export interface PosArea {
  id: string;
  name: string;
  tables: PosTable[];
}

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
    if (v.type !== "dine_in" && !v.customerName)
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
  seat: number | null;
  courseName: string | null;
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
  status: "open" | "bill_printed" | "paid" | "voided";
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
}

export interface OpenOrderSummary {
  id: string;
  number: number;
  type: OrderType;
  label: string;
  totalMinor: string;
  openedAt: string;
  version: number;
}

export interface ReceiptView {
  billId: string;
  number: string;
  orderNumber: number;
  type: OrderType;
  label: string;
  outlet: { name: string; address: string | null; phone: string | null; footer: string | null };
  register: string;
  cashier: string;
  paidAt: string;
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
