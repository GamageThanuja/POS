import { z } from "zod";

/**
 * Auth, device and approval API contracts (URS §3, NFR-06; docs/plans/M2.md).
 * Shared by the web client, the route handlers and the realtime handshake.
 */

export const DEVICE_COOKIE = "pos_device";
export const SESSION_COOKIE = "pos_session";
/** Back-office session (decision B1): separate from the POS device session. */
export const BO_SESSION_COOKIE = "bo_session";
export const CSRF_HEADER = "x-csrf-token";
export const APPROVAL_HEADER = "x-approval-token";

const uuid = z.uuid();
/** FR-USR-01: exactly 4 digits (owner 2026-12-10; the URS allows 4–6). */
export const pinSchema = z.string().regex(/^\d{4}$/, "A PIN is 4 digits");

export const deviceKinds = ["terminal", "tablet", "kds", "phone"] as const;
export type DeviceKind = (typeof deviceKinds)[number];

/** Every API error has this shape. `code` is stable; `message` is for staff. */
export const apiErrorCodes = [
  "bad_request",
  "unauthenticated", // no or expired session
  "device_unknown", // no or revoked device: enrol it again
  "forbidden",
  "approval_required", // FR-USR-05: open the approval pop-up (W6)
  "approval_invalid", // used, expired or for another action
  "wrong_pin",
  "locked", // NFR-06 lockout
  "pin_change_required",
  "pin_taken",
  "conflict",
  "not_found",
  "expired",
  "rate_limited",
  "internal",
] as const;
export type ApiErrorCode = (typeof apiErrorCodes)[number];

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(apiErrorCodes),
    message: z.string(),
    requestId: z.string().optional(),
    /** approval_required: the permission to approve. */
    permission: z.string().optional(),
    /** locked: ISO time the PIN pad unlocks. */
    lockedUntil: z.string().optional(),
    /** wrong_pin: tries left before the lockout. */
    attemptsLeft: z.number().int().nonnegative().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>["error"];

// ── Devices ────────────────────────────────────────────────────────────────

/**
 * POS1 (owner, 2026-12-08): no pairing for now. A browser enrols itself as an
 * active terminal on the outlet's first counter (docs/plans/POS1.md §1).
 */
export const enrolResultSchema = z.object({
  device: z.object({ id: uuid, name: z.string(), kind: z.enum(deviceKinds) }),
  outlet: z.object({ id: uuid, name: z.string() }),
});
export type EnrolResult = z.infer<typeof enrolResultSchema>;

// ── Login and session ──────────────────────────────────────────────────────

export const loginSchema = z
  .object({ pin: pinSchema, newPin: pinSchema.optional() })
  .refine((v) => v.newPin === undefined || v.newPin !== v.pin, {
    message: "The new PIN must be different",
    path: ["newPin"],
  });

export const logoutSchema = z.object({ reason: z.enum(["manual", "idle"]).default("manual") });

export const sessionInfoSchema = z.object({
  user: z.object({ id: uuid, name: z.string(), role: z.string() }),
  device: z.object({ id: uuid, name: z.string(), kind: z.enum(deviceKinds) }),
  csrfToken: z.string(),
  /** FR-USR-02. null: this device never idle-locks (KDS). */
  idleLockSeconds: z.number().int().positive().nullable(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

// ── Manager approvals (FR-USR-05, -06; W6) ─────────────────────────────────

/** The checked values a limited permission is approved for (a discount %, an amount). */
export const approvalContextSchema = z
  .object({
    percent: z
      .string()
      .regex(/^\d{1,3}(\.\d{1,4})?$/)
      .optional(),
    amountMinor: z
      .string()
      .regex(/^\d{1,15}$/)
      .optional(),
  })
  .strict();
export type ApprovalContext = z.infer<typeof approvalContextSchema>;

export const approvalRequestSchema = z.object({
  permission: z.string().min(1).max(64),
  subjectType: z.string().min(1).max(40),
  subjectId: uuid.nullable().default(null),
  /** The exact body of the action being approved; the token only works for it. */
  payload: z.unknown(),
  context: approvalContextSchema.default({}),
  reasonCode: z.string().trim().min(1).max(80),
  reasonNote: z.string().trim().max(200).optional(),
  pin: pinSchema,
});
export type ApprovalRequest = z.input<typeof approvalRequestSchema>;

export const approvalGrantSchema = z.object({
  approvalToken: z.string(),
  approver: z.object({ id: uuid, name: z.string() }),
  expiresAt: z.string(),
});
export type ApprovalGrant = z.infer<typeof approvalGrantSchema>;
