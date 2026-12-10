import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { bytea, enumCheck, idColumn, money, rate, tenantId, timestamps } from "./common";

/** Outlets, registers, stations, people, devices, sessions, approvals, audit (URS §3). */

export const outlets = pgTable(
  "outlets",
  {
    id: idColumn(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    address: text().notNull().default(""),
    phone: text().notNull().default(""),
    taxNumber: text().notNull().default(""),
    billHeader: text().notNull().default(""),
    billFooter: text().notNull().default(""),
    logoPath: text(),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("outlets_tenant_code_uq").on(t.tenantId, t.code)],
);

/** A cashier counter: drawer + bill printer + its own bill sequence (FR-BIL-13). */
export const registers = pgTable(
  "registers",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    code: text().notNull(),
    name: text().notNull(),
    billPrefix: text().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("registers_outlet_code_uq").on(t.outletId, t.code),
    uniqueIndex("registers_outlet_prefix_uq").on(t.outletId, t.billPrefix),
    check("registers_prefix_check", sql`${t.billPrefix} ~ '^[A-Z0-9]{1,4}$'`),
  ],
);

export const STATION_MODES = ["screen_and_printer", "screen_only", "printer_only"] as const;

/** Kitchen, Bar… (URS §7, FR-KIT-10). Timers are per station (FR-KIT-04, -14). */
export const stations = pgTable(
  "stations",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    code: text().notNull(),
    name: text().notNull(),
    ticketLabel: text().notNull(),
    mode: text().notNull().default("screen_and_printer"),
    autoAccept: boolean().notNull().default(false),
    amberAfterS: integer().notNull().default(600),
    redAfterS: integer().notNull().default(1200),
    unacceptedAlertS: integer().notNull().default(180),
    sort: integer().notNull().default(0),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("stations_outlet_code_uq").on(t.outletId, t.code),
    enumCheck("stations_mode_check", t.mode, STATION_MODES),
    check(
      "stations_timers_check",
      sql`${t.amberAfterS} > 0 and ${t.redAfterS} > ${t.amberAfterS} and ${t.unacceptedAlertS} > 0`,
    ),
  ],
);

export const ROLE_CODES = ["owner", "manager", "cashier", "waiter", "kitchen"] as const;

export const roles = pgTable(
  "roles",
  {
    id: idColumn(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("roles_tenant_code_uq").on(t.tenantId, t.code),
    enumCheck("roles_code_check", t.code, ROLE_CODES),
  ],
);

/** W18 matrix rows (FR-USR-04). Permission codes are the catalogue in @pos/core/auth. */
export const rolePermissions = pgTable(
  "role_permissions",
  {
    id: idColumn(),
    tenantId: tenantId(),
    roleId: uuid()
      .notNull()
      .references(() => roles.id),
    permission: text().notNull(),
    mode: text().notNull(),
    limitPercent: rate(),
    limitMinor: money(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("role_permissions_role_perm_uq").on(t.roleId, t.permission),
    enumCheck("role_permissions_mode_check", t.mode, ["allow", "approval", "deny"]),
    check(
      "role_permissions_limits_check",
      sql`(${t.limitPercent} is null or ${t.limitPercent} between 0 and 100) and (${t.limitMinor} is null or ${t.limitMinor} >= 0)`,
    ),
  ],
);

export const users = pgTable(
  "users",
  {
    id: idColumn(),
    tenantId: tenantId(),
    name: text().notNull(),
    mobile: text().notNull().default(""),
    roleId: uuid()
      .notNull()
      .references(() => roles.id),
    /** argon2id hash of the 4-digit PIN (FR-USR-01, NFR-06). */
    pinHash: text().notNull(),
    mustChangePin: boolean().notNull().default(true),
    status: text().notNull().default("active"),
    /** Back-office login (Phase 2). */
    email: text(),
    passwordHash: text(),
    /** Failed back-office passwords in a row; 5 lock the login for 15 minutes (P2-QR). */
    passwordFailures: integer().notNull().default(0),
    passwordLockedUntil: timestamp({ withTimezone: true }),
    deactivatedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("users_status_check", t.status, ["active", "inactive"]),
    uniqueIndex("users_tenant_email_uq")
      .on(t.tenantId, t.email)
      .where(sql`${t.email} is not null`),
  ],
);

/**
 * Outlets a user works at, with the PIN lookup key HMAC(pepper, outlet‖pin):
 * a PIN is unique within an outlet (FR-ADM-10) and found without scanning hashes.
 */
export const userOutlets = pgTable(
  "user_outlets",
  {
    tenantId: tenantId(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    pinLookup: bytea().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "user_outlets_pk", columns: [t.userId, t.outletId] }),
    uniqueIndex("user_outlets_pin_uq").on(t.outletId, t.pinLookup),
  ],
);

export const DEVICE_KINDS = ["terminal", "tablet", "kds", "phone"] as const;

/** Registered devices (prompt §5.2). Token lookups go through SECURITY DEFINER resolvers (M2). */
export const devices = pgTable(
  "devices",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    kind: text().notNull(),
    name: text().notNull(),
    registerId: uuid().references(() => registers.id),
    stationId: uuid().references(() => stations.id),
    status: text().notNull().default("pending"),
    pairingCodeHash: bytea(),
    pairingExpiresAt: timestamp({ withTimezone: true }),
    tokenHash: bytea(),
    approvedBy: uuid().references(() => users.id),
    failedPinAttempts: integer().notNull().default(0),
    /** Start of the window the failures are counted in (NFR-06; docs/plans/M2.md review). */
    failedPinSince: timestamp({ withTimezone: true }),
    lockedUntil: timestamp({ withTimezone: true }),
    lastSeenAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("devices_kind_check", t.kind, DEVICE_KINDS),
    enumCheck("devices_status_check", t.status, ["pending", "active", "revoked"]),
    uniqueIndex("devices_token_uq")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
    check("devices_attempts_check", sql`${t.failedPinAttempts} >= 0`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: idColumn(),
    tenantId: tenantId(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    deviceId: uuid()
      .notNull()
      .references(() => devices.id),
    tokenHash: bytea().notNull(),
    csrfHash: bytea().notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("sessions_token_uq").on(t.tokenHash),
    index("sessions_device_idx").on(t.deviceId),
  ],
);

/** FR-USR-07. */
export const clockEvents = pgTable(
  "clock_events",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    deviceId: uuid().references(() => devices.id),
    kind: text().notNull(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    enumCheck("clock_events_kind_check", t.kind, ["in", "out"]),
    index("clock_events_user_at_idx").on(t.userId, t.at),
  ],
);

/**
 * Inline manager approvals (FR-USR-05, -06): a single-use token bound to the
 * exact action (payload_hash) and recording the approver and reason.
 */
export const approvals = pgTable(
  "approvals",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    permission: text().notNull(),
    subjectType: text().notNull(),
    subjectId: uuid(),
    payloadHash: bytea().notNull(),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id),
    approvedBy: uuid().references(() => users.id),
    deviceId: uuid().references(() => devices.id),
    reasonCode: text(),
    reasonNote: text(),
    tokenHash: bytea(),
    status: text().notNull().default("pending"),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("approvals_status_check", t.status, [
      "pending",
      "approved",
      "used",
      "expired",
      "rejected",
    ]),
    uniqueIndex("approvals_token_uq")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
    check("approvals_used_check", sql`(${t.status} = 'used') = (${t.usedAt} is not null)`),
  ],
);

/** Append-only audit trail (FR-RPT-02, -03). pos_app may only INSERT and SELECT. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid().references(() => outlets.id),
    userId: uuid().references(() => users.id),
    approverId: uuid().references(() => users.id),
    deviceId: uuid().references(() => devices.id),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: uuid(),
    before: jsonb(),
    after: jsonb(),
    requestId: text(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    index("audit_log_tenant_at_idx").on(t.tenantId, t.at),
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
  ],
);

export { bytea };
