import { z } from "zod";

/**
 * Outlet settings stored in the `settings` table as JSON per key. Phase 1
 * fills them from the seed and `pnpm cli`; the Phase 2 back office edits them
 * through the same schemas (FR-ADM-14..-19). Money is minor units as a string.
 */

const minor = z.string().regex(/^\d+$/, "minor units as a whole-number string");
const percent = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/);
const orderType = z.enum(["dine_in", "takeaway", "delivery"]);

export const settingsSchemas = {
  service_charge: z.object({
    ratePercent: percent,
    orderTypes: z.array(orderType),
  }),
  rounding: z.object({
    /** 100 = nearest Rs. 1 (URS §9). 1 = no rounding. */
    incrementMinor: minor,
  }),
  quick_cash: z.object({
    exact: z.boolean(),
    notesMinor: z.array(minor).max(6),
    smartSuggestions: z.boolean(),
  }),
  cash: z.object({
    defaultFloatMinor: minor,
    /** FR-CSH-03. */
    drawerLimitMinor: minor,
    /** FR-CSH-07. */
    differenceLimitMinor: minor,
    /** FR-CSH-06. */
    blindClose: z.boolean(),
    denominationsMinor: z.array(minor).min(1),
    looseCoins: z.boolean(),
  }),
  kds: z.object({
    estimateChoicesMin: z.array(z.number().int().positive()).min(1),
    recallWindowMin: z.number().int().positive(),
  }),
  ordering: z.object({
    orderNumberStart: z.number().int().positive(),
    prebillButton: z.boolean(),
    idleLockSeconds: z.number().int().min(30),
    requireKitchenAcceptance: z.boolean(),
  }),
  billing: z.object({
    copiesAfterPayment: z.number().int().min(0).max(3),
    tips: z.boolean(),
  }),
  delivery: z.object({
    mode: z.enum(["fixed", "zone"]),
    chargeMinor: minor,
    zones: z.array(z.object({ name: z.string().min(1), chargeMinor: minor })),
  }),
  open_items: z.object({
    defaultTaxGroup: z.string().min(1),
    reportGroup: z.string().min(1),
  }),
  booking: z.object({
    slotMinutes: z.number().int().positive(),
    reservedSoonMinutes: z.number().int().positive(),
    noShowAfterMinutes: z.number().int().positive(),
  }),
  posting: z.object({
    /** FR-INT-02: one summary journal per day (default) or one per bill. */
    mode: z.enum(["per_day", "per_bill"]),
  }),
  reasons: z.object({
    void: z.array(z.string().min(1)).min(1),
    discount: z.array(z.string().min(1)).min(1),
    refund: z.array(z.string().min(1)).min(1),
    reject: z.array(z.string().min(1)).min(1),
  }),
  /** PIN lockout, sessions, approvals and pairing (NFR-06, FR-USR-02, -05; docs/plans/M2.md). */
  auth: z.object({
    lockoutAttempts: z.number().int().min(3).max(10),
    lockoutSeconds: z.number().int().min(30).max(3600),
    sessionMaxHours: z.number().int().min(1).max(24),
    approvalTtlSeconds: z.number().int().min(30).max(600),
    pairingTtlMinutes: z.number().int().min(5).max(60),
  }),
  /** Phase 2 features stay off in Phase 1. */
  features: z.object({
    coupons: z.boolean(),
    giftCards: z.boolean(),
    loyalty: z.boolean(),
    qrOrdering: z.boolean(),
    onlineBooking: z.boolean(),
  }),
  /** QR ordering (P2-QR, decision D2): the first order of a seating always waits for a waiter. */
  qr: z.object({ approveEveryRound: z.boolean() }),
} as const;

export type SettingsKey = keyof typeof settingsSchemas;
export type Settings = { [K in SettingsKey]: z.infer<(typeof settingsSchemas)[K]> };

export function parseSetting<K extends SettingsKey>(key: K, value: unknown): Settings[K] {
  return settingsSchemas[key].parse(value) as Settings[K];
}

/** Used when an outlet has no row for a key (the seed writes every key). */
export const DEFAULT_AUTH_SETTINGS: Settings["auth"] = {
  lockoutAttempts: 5,
  lockoutSeconds: 300,
  sessionMaxHours: 14,
  approvalTtlSeconds: 120,
  pairingTtlMinutes: 15,
};
