import { z } from "zod";

/**
 * Auth, device and approval API contracts (URS §3, NFR-06; docs/plans/M2.md).
 * Shared by the web client, the route handlers and the realtime handshake.
 */

export const DEVICE_COOKIE = "pos_device";
export const SESSION_COOKIE = "pos_session";
export const CSRF_HEADER = "x-csrf-token";
export const APPROVAL_HEADER = "x-approval-token";

const uuid = z.uuid();
export const pinSchema = z.string().regex(/^\d{4,6}$/, "A PIN is 4 to 6 digits");

export const deviceKinds = ["terminal", "tablet", "kds", "phone"] as const;
export type DeviceKind = (typeof deviceKinds)[number];

/** Every API error has this shape. `code` is stable; `message` is for staff. */
export const apiErrorCodes = [
  "bad_request",
  "unauthenticated", // no or expired session
  "device_unknown", // no or revoked device: pair it (/device)
  "device_pending",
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

export const outletDirectorySchema = z.object({
  outlets: z.array(z.object({ id: uuid, code: z.string(), name: z.string() })),
});

export const deviceRegisterSchema = z.object({
  outletId: uuid,
  name: z.string().trim().min(1).max(40),
  kind: z.enum(deviceKinds),
});

export const deviceApproveSchema = z.object({
  registerId: uuid.optional(),
  stationId: uuid.optional(),
  pin: pinSchema,
});

export const deviceInfoSchema = z.object({
  id: uuid,
  name: z.string(),
  kind: z.enum(deviceKinds),
  status: z.enum(["pending", "active"]),
  outlet: z.object({ id: uuid, name: z.string() }),
  register: z.object({ id: uuid, name: z.string() }).nullable(),
  station: z.object({ id: uuid, name: z.string() }).nullable(),
  /** Pending only: choices for step 2 of pairing. */
  registers: z.array(z.object({ id: uuid, name: z.string() })).optional(),
  stations: z.array(z.object({ id: uuid, name: z.string() })).optional(),
  pairingExpiresAt: z.string().nullable(),
  lockedUntil: z.string().nullable(),
});
export type DeviceInfo = z.infer<typeof deviceInfoSchema>;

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
  clockedInAt: z.string().nullable(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

// ── Clock in / out (FR-USR-07) ─────────────────────────────────────────────

export const clockSchema = z.object({ pin: pinSchema, kind: z.enum(["in", "out"]) });
export const clockResultSchema = z.object({
  user: z.object({ name: z.string() }),
  kind: z.enum(["in", "out"]),
  at: z.string(),
});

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
