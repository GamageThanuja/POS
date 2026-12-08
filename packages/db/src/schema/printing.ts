import { sql } from "drizzle-orm";
import {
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
import { enumCheck, idColumn, tenantId, timestamps } from "./common";
import { bytea, devices, outlets, registers, stations } from "./org";

/** Print agents, printers, print jobs, notification outbox, settings (URS §13; prompt §6). */

/** A paired print agent (v3). Token lookups go through a SECURITY DEFINER resolver (M7). */
export const printAgents = pgTable(
  "print_agents",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    name: text().notNull(),
    deviceId: uuid().references(() => devices.id),
    pairingCodeHash: bytea(),
    pairingExpiresAt: timestamp({ withTimezone: true }),
    tokenHash: bytea(),
    status: text().notNull().default("pending"),
    version: text(),
    lastSeenAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("print_agents_status_check", t.status, ["pending", "active", "revoked"]),
    uniqueIndex("print_agents_token_uq")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
  ],
);

export const printers = pgTable(
  "printers",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    agentId: uuid().references(() => printAgents.id),
    /** Name in the agent's config.json. */
    agentPrinterName: text().notNull(),
    name: text().notNull(),
    connection: text().notNull(),
    address: text().notNull().default(""),
    paperMm: integer().notNull().default(80),
    /** Bill printer of this register (FR-PRN-03); its drawer opens on cash (FR-PRN-04). */
    registerId: uuid().references(() => registers.id),
    printsReports: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: text().notNull().default("unknown"),
    queueLength: integer().notNull().default(0),
    statusAt: timestamp({ withTimezone: true }),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("printers_outlet_name_uq").on(t.outletId, t.name),
    enumCheck("printers_connection_check", t.connection, ["usb", "network", "bluetooth"]),
    enumCheck("printers_status_check", t.status, [
      "unknown",
      "ok",
      "waiting",
      "offline",
      "paper_out",
    ]),
    check("printers_paper_check", sql`${t.paperMm} in (58, 80)`),
    check("printers_queue_check", sql`${t.queueLength} >= 0`),
  ],
);

export const stationPrinters = pgTable(
  "station_printers",
  {
    tenantId: tenantId(),
    stationId: uuid()
      .notNull()
      .references(() => stations.id),
    printerId: uuid()
      .notNull()
      .references(() => printers.id),
    copies: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "station_printers_pk", columns: [t.stationId, t.printerId] }),
    check("station_printers_copies_check", sql`${t.copies} between 1 and 5`),
  ],
);

export const PRINT_JOB_KINDS = [
  "bill",
  "pre_bill",
  "tax_invoice",
  "kot",
  "bot",
  "cancel",
  "moved",
  "slip",
  "refund",
  "x",
  "shift",
  "z",
  "drawer",
  "test",
] as const;

/** FR-PRN-05, -06: queued in order, printed once (dedupe_key). */
export const printJobs = pgTable(
  "print_jobs",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    printerId: uuid()
      .notNull()
      .references(() => printers.id),
    /** The agent's device, for realtime routing. */
    deviceId: uuid().references(() => devices.id),
    kind: text().notNull(),
    payload: jsonb().notNull(),
    reprint: integer().notNull().default(0),
    openDrawer: text().notNull().default("no"),
    dedupeKey: text().notNull(),
    status: text().notNull().default("queued"),
    attempts: integer().notNull().default(0),
    error: text(),
    printedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    enumCheck("print_jobs_kind_check", t.kind, PRINT_JOB_KINDS),
    enumCheck("print_jobs_status_check", t.status, ["queued", "sent", "printed", "failed"]),
    enumCheck("print_jobs_drawer_check", t.openDrawer, ["no", "yes"]),
    check("print_jobs_reprint_drawer_check", sql`${t.reprint} = 0 or ${t.openDrawer} = 'no'`),
    uniqueIndex("print_jobs_dedupe_uq").on(t.tenantId, t.dedupeKey),
    index("print_jobs_printer_status_idx").on(t.printerId, t.status, t.createdAt),
  ],
);

/** SMS and email go only through here (CLAUDE.md rule 14). */
export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid().references(() => outlets.id),
    channel: text().notNull(),
    recipient: text().notNull(),
    template: text().notNull(),
    data: jsonb().notNull(),
    status: text().notNull().default("pending"),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
    error: text(),
    ...timestamps,
  },
  (t) => [
    enumCheck("notification_outbox_channel_check", t.channel, ["sms", "email"]),
    enumCheck("notification_outbox_status_check", t.status, ["pending", "sent", "failed"]),
    index("notification_outbox_due_idx").on(t.status, t.nextAttemptAt),
  ],
);

/**
 * Outlet settings as typed JSON per key (schemas in @pos/contracts/settings).
 * effective_from lets rate changes be scheduled; the newest row ≤ now applies.
 */
export const settings = pgTable(
  "settings",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    key: text().notNull(),
    value: jsonb().notNull(),
    effectiveFrom: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [uniqueIndex("settings_outlet_key_from_uq").on(t.outletId, t.key, t.effectiveFrom)],
);
