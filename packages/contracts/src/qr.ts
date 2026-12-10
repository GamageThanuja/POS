import { z } from "zod";

/**
 * QR ordering (docs/plans/P2-QR.md; URS §8 FR-QR-*; decisions D1–D3) and the
 * back office's QR page. Money is minor units as strings, like the POS wire.
 */

const uuid = z.uuid();

/** FR-QR-10: what one guest order may hold. */
export const QR_LIMITS = {
  maxQuantity: 20,
  maxLines: 30,
  maxAddons: 10,
  /** Orders per table in RATE_WINDOW_MINUTES. */
  ordersPerWindow: 5,
  windowMinutes: 10,
} as const;

export const guestLineSchema = z.object({
  /** The guest's UUID for the line; it becomes the order line's id. */
  id: uuid,
  itemId: uuid,
  quantity: z.number().int().min(1).max(QR_LIMITS.maxQuantity),
  addonOptionIds: z.array(uuid).max(QR_LIMITS.maxAddons).default([]),
  note: z.string().trim().max(100).optional(),
});
export type GuestLine = z.input<typeof guestLineSchema>;

export const guestOrderSchema = z.object({
  /** The guest's UUID: a resend after a lost answer is a no-op (CLAUDE.md rule 8). */
  id: uuid,
  lines: z.array(guestLineSchema).min(1).max(QR_LIMITS.maxLines),
  note: z.string().trim().max(200).optional(),
});
export type GuestOrderInput = z.input<typeof guestOrderSchema>;

export const tableCallKinds = ["waiter", "bill"] as const;
export type TableCallKind = (typeof tableCallKinds)[number];
export const guestCallSchema = z.object({ kind: z.enum(tableCallKinds) });

export const qrOrderStatuses = ["pending", "queued", "sent", "rejected"] as const;
export type QrOrderStatus = (typeof qrOrderStatuses)[number];

/** Why ordering is closed at this table, or null while the guest may order. */
export type GuestClosedReason = "qr_off" | "table_closed" | null;

export interface GuestMenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceMinor: string;
  soldOut: boolean;
  addonGroupIds: string[];
}

export interface GuestAddonGroup {
  id: string;
  name: string;
  required: boolean;
  minChoices: number;
  maxChoices: number;
  options: { id: string; name: string; priceMinor: string }[];
}

/** One line on the table's order as the guest sees it. */
export interface GuestOrderLine {
  id: string;
  name: string;
  quantity: string;
  amountMinor: string;
  addons: string[];
  note: string | null;
  /** ordered → preparing → ready → served; null when no kitchen makes it. Voided lines are left out. */
  kitchen: "ordered" | "preparing" | "ready" | "served" | null;
}

export interface GuestView {
  outlet: { name: string };
  table: { name: string };
  closed: GuestClosedReason;
  categories: { id: string; name: string }[];
  items: GuestMenuItem[];
  addonGroups: GuestAddonGroup[];
  /** The table's order this seating (all rounds, staff ones too). */
  lines: GuestOrderLine[];
  /** Items only; service charge and VAT are added on the bill. */
  itemsTotalMinor: string;
  /** This seating's QR orders, newest first. */
  requests: { id: string; status: QrOrderStatus; createdAt: string; rejectReason: string | null }[];
  calls: { kind: TableCallKind; since: string }[];
}

// ── POS side ────────────────────────────────────────────────────────────────

export interface PosQrOrder {
  id: string;
  orderId: string | null;
  tableId: string;
  tableName: string;
  status: "pending";
  createdAt: string;
  previewMinor: string;
  note: string | null;
  lines: { name: string; quantity: number; addons: string[]; note: string | null }[];
}

export interface PosTableCall {
  id: string;
  tableId: string;
  tableName: string;
  kind: TableCallKind;
  createdAt: string;
}

export interface PosQrList {
  enabled: boolean;
  orders: PosQrOrder[];
  calls: PosTableCall[];
}

export const qrRejectSchema = z.object({ reason: z.string().trim().min(1).max(140) });

// ── Back office ─────────────────────────────────────────────────────────────

export interface AdminQrTable {
  id: string;
  name: string;
  area: string;
  qrEnabled: boolean;
  /** The address on the card. */
  url: string;
  /** The QR code as an SVG document. */
  svg: string;
}

export interface AdminQrPage {
  outletName: string;
  qrOrdering: boolean;
  approveEveryRound: boolean;
  tables: AdminQrTable[];
}

export const adminQrSettingsSchema = z.object({
  qrOrdering: z.boolean(),
  approveEveryRound: z.boolean(),
});
export const adminQrTableSchema = z.object({ qrEnabled: z.boolean() });

export const adminLoginSchema = z.object({
  email: z.email().max(200),
  password: z.string().min(1).max(200),
});
