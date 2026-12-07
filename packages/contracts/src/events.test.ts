import { describe, expect, it } from "vitest";
import { parseEventPayload, roomsFor, type RealtimeEvent } from "./events";

const base: RealtimeEvent = {
  type: "table.updated",
  tenantId: "0193b3a0-0000-7000-8000-000000000001",
  outletId: "0193b3a0-0000-7000-8000-000000000002",
  entityId: "0193b3a0-0000-7000-8000-000000000003",
  version: 4,
  at: "2026-12-08T10:00:00.000+05:30",
};

describe("roomsFor", () => {
  it("sends outlet events to the outlet room", () => {
    expect(roomsFor(base)).toEqual([`outlet:${base.outletId}`]);
  });

  it("adds the station room for station events", () => {
    const stationId = "0193b3a0-0000-7000-8000-000000000004";
    expect(roomsFor({ ...base, type: "kds.ticket.updated", stationId })).toEqual([
      `outlet:${base.outletId}`,
      `station:${stationId}`,
    ]);
  });

  it("sends device events only to that device", () => {
    const deviceId = "0193b3a0-0000-7000-8000-000000000005";
    expect(roomsFor({ ...base, type: "print_job.created", deviceId })).toEqual([
      `device:${deviceId}`,
    ]);
  });
});

describe("parseEventPayload", () => {
  it("parses a valid payload", () => {
    expect(parseEventPayload(JSON.stringify(base))).toEqual(base);
  });

  it.each([
    "not json",
    "{}",
    JSON.stringify({ ...base, type: "unknown" }),
    JSON.stringify({ ...base, outletId: "x" }),
  ])("rejects %s", (raw) => {
    expect(parseEventPayload(raw)).toBeNull();
  });
});
