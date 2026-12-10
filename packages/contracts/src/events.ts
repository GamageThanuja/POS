import { z } from "zod";

/**
 * Realtime events (CLAUDE.md: apps/realtime). The database emits them with
 * pg_notify(REALTIME_CHANNEL, json) in the same transaction as the change, so
 * an event is only ever delivered for committed data. Payloads carry ids and a
 * version, never business data: clients refetch from the API, which applies
 * permissions. This also keeps payloads far below NOTIFY's 8000-byte limit.
 */
export const REALTIME_CHANNEL = "pos_events";

export const realtimeEventTypes = [
  "table.updated", // FR-TBL-05
  "order.updated",
  "reservation.updated",
  "kds.ticket.updated", // FR-KIT-*
  "kds.alert", // FR-KIT-14 unaccepted order
  "item.availability", // FR-ORD-10, FR-KIT-08
  "approval.requested", // FR-USR-05
  "approval.resolved",
  "print_job.created", // FR-PRN-*
  "print_job.updated",
  "printer.status", // FR-PRN-09
  "shift.updated",
  "qr.updated", // P2-QR: a QR order or a table call (FR-QR-04, -07)
] as const;
export type RealtimeEventType = (typeof realtimeEventTypes)[number];

const uuid = z.uuid();

export const realtimeEventSchema = z.object({
  type: z.enum(realtimeEventTypes),
  tenantId: uuid,
  outletId: uuid,
  /** Station room (KDS, station printers) when the event concerns one station. */
  stationId: uuid.optional(),
  /** Device room when the event targets one device (e.g. a print agent). */
  deviceId: uuid.optional(),
  entityId: uuid,
  /** Row version after the change, for optimistic-lock reconciliation. */
  version: z.number().int().nonnegative().optional(),
  /** ISO timestamp of the commit. */
  at: z.iso.datetime({ offset: true }),
});
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>;

export const room = {
  outlet: (id: string) => `outlet:${id}`,
  station: (id: string) => `station:${id}`,
  device: (id: string) => `device:${id}`,
};

/**
 * Rooms an event is delivered to. Device-targeted events go only to that
 * device; station events go to the station and the whole outlet (floor plans
 * and waiter devices show KDS status too).
 */
export function roomsFor(event: RealtimeEvent): string[] {
  if (event.deviceId) return [room.device(event.deviceId)];
  const rooms = [room.outlet(event.outletId)];
  if (event.stationId) rooms.push(room.station(event.stationId));
  return rooms;
}

/** Parses a raw NOTIFY payload; returns null for anything malformed. */
export function parseEventPayload(payload: string): RealtimeEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    return null;
  }
  const result = realtimeEventSchema.safeParse(json);
  return result.success ? result.data : null;
}
