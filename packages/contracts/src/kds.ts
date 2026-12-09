import { z } from "zod";

/**
 * Kitchen display contracts (docs/plans/M6.md; URS §7, W9). Times are ISO
 * strings; quantities decimal strings (CLAUDE.md rule 2).
 */

const uuid = z.uuid();
const version = z.number().int().positive();

export const kdsAcceptSchema = z.object({
  version,
  /** Minutes, from settings.kds.estimateChoicesMin; null = no estimate. */
  estimateMin: z.number().int().positive().max(240).nullable(),
});
export const kdsLineSchema = z.object({ version, lineId: uuid, done: z.boolean() });
export const kdsVersionSchema = z.object({ version });
export const kdsRejectSchema = z.object({
  version,
  lineId: uuid,
  reason: z.string().trim().min(1).max(80),
});
export const kdsSoldOutSchema = z.object({ itemId: uuid, soldOut: z.boolean() });

export type KdsTicketStatus = "new" | "cooking" | "ready" | "completed";
export type KdsTicketKind = "new" | "addon" | "cancel" | "moved";
export type KdsLineState = "pending" | "done" | "rejected" | "voided";

export interface KdsStation {
  id: string;
  name: string;
  autoAccept: boolean;
  amberAfterS: number;
  redAfterS: number;
  unacceptedAlertS: number;
}

export interface KdsCard {
  id: string;
  version: number;
  kind: KdsTicketKind;
  status: KdsTicketStatus;
  label: string;
  orderId: string;
  orderNumber: number;
  orderType: "dine_in" | "takeaway" | "delivery";
  waiter: string | null;
  guests: number | null;
  sentAt: string;
  acceptedBy: string | null;
  acceptedAt: string | null;
  estimateMin: number | null;
  readyAt: string | null;
  completedAt: string | null;
  lines: {
    id: string;
    name: string;
    quantity: string;
    addons: string[];
    note: string | null;
    course: string | null;
    state: KdsLineState;
    rejectedReason: string | null;
  }[];
}

export interface KdsView {
  station: KdsStation;
  stations: { id: string; name: string }[];
  /** Server clock, so timers don't depend on the tablet's clock. */
  now: string;
  cards: KdsCard[];
  totals: { name: string; quantity: string }[];
  soldOut: { itemId: string; name: string }[];
  /** Items of this station, for marking one sold out. */
  items: { itemId: string; name: string }[];
  estimateChoicesMin: number[];
  recallWindowMin: number;
  rejectReasons: string[];
}

/** What the waiter sees for an order (FR-KIT-13, docs/plans/M6.md). */
export type OrderKitchenStatus = "new" | "cooking" | "ready" | "served";

export interface OrderKitchenView {
  status: OrderKitchenStatus | null;
  /** Stations whose cards are Ready (Finish pressed, not yet Served). */
  ready: string[];
  /** The kitchen is still making something: the order can't be paid yet (owner 2026-12-10). */
  preparing: boolean;
  stations: {
    station: string;
    status: KdsTicketStatus;
    estimateMin: number | null;
    acceptedAt: string | null;
    sentAt: string;
  }[];
}
