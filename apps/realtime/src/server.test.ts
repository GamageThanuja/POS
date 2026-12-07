import type { AddressInfo } from "node:net";
import { createLogger } from "@pos/config/logger";
import { REALTIME_CHANNEL, type RealtimeEvent } from "@pos/contracts/events";
import postgres from "postgres";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRealtimeServer, denyAll, type Principal, type RealtimeServer } from "./server";

/** Integration: real PostgreSQL LISTEN/NOTIFY + real Socket.IO clients. */
const url = process.env.TEST_DATABASE_URL;
const silent = createLogger({ name: "test", level: "silent" });

const OUTLET = "0193b3a0-0000-7000-8000-00000000000a";
const OTHER_OUTLET = "0193b3a0-0000-7000-8000-00000000000b";
const TENANT = "0193b3a0-0000-7000-8000-000000000001";
const STATION = "0193b3a0-0000-7000-8000-0000000000c1";
const AGENT_DEVICE = "0193b3a0-0000-7000-8000-0000000000d1";

const principals: Record<string, Principal> = {
  waiter: { kind: "staff", tenantId: TENANT, outletId: OUTLET, stationIds: [] },
  kitchen: { kind: "kds", tenantId: TENANT, outletId: OUTLET, stationIds: [STATION] },
  other: { kind: "staff", tenantId: TENANT, outletId: OTHER_OUTLET, stationIds: [] },
  agent: {
    kind: "print-agent",
    tenantId: TENANT,
    outletId: OUTLET,
    deviceId: AGENT_DEVICE,
    stationIds: [],
  },
};

function event(partial: Partial<RealtimeEvent>): RealtimeEvent {
  return {
    type: "table.updated",
    tenantId: TENANT,
    outletId: OUTLET,
    entityId: "0193b3a0-0000-7000-8000-0000000000e1",
    at: new Date().toISOString(),
    ...partial,
  };
}

describe.skipIf(!url)("realtime server (integration)", () => {
  let server: RealtimeServer;
  let notifier: postgres.Sql;
  let base: string;
  const clients: Socket[] = [];

  async function client(name: string): Promise<{ socket: Socket; events: RealtimeEvent[] }> {
    const socket = connect(base, {
      auth: { as: name },
      transports: ["websocket"],
      reconnection: false,
    });
    clients.push(socket);
    const events: RealtimeEvent[] = [];
    socket.on("event", (e: RealtimeEvent) => events.push(e));
    await new Promise<void>((resolve, reject) => {
      socket.on("connect", () => resolve());
      socket.on("connect_error", reject);
    });
    return { socket, events };
  }

  async function notify(e: RealtimeEvent | string) {
    const payload = typeof e === "string" ? e : JSON.stringify(e);
    await notifier`select pg_notify(${REALTIME_CHANNEL}, ${payload})`;
  }

  const settle = () => new Promise((r) => setTimeout(r, 200));

  beforeAll(async () => {
    server = createRealtimeServer({
      sql: postgres(url!, { max: 2, onnotice: () => {} }),
      authenticate: async (hs) => principals[(hs.auth as { as?: string }).as ?? ""] ?? null,
      log: silent,
      origin: "https://localhost",
    });
    await new Promise<void>((r) => server.http.listen(0, r));
    await server.ready;
    base = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
    notifier = postgres(url!, { max: 1, onnotice: () => {} });
  });

  afterAll(async () => {
    for (const c of clients) c.disconnect();
    await notifier?.end({ timeout: 5 });
    await server?.close();
  });

  it("reports healthy once LISTEN is active", async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", service: "realtime" });
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it("rejects unauthenticated sockets", async () => {
    await expect(client("nobody")).rejects.toThrow(/unauthorized/);
  });

  it("routes outlet, station and device events to the right clients only", async () => {
    const waiter = await client("waiter");
    const kitchen = await client("kitchen");
    const other = await client("other");
    const agent = await client("agent");

    await notify(event({ type: "table.updated" }));
    await notify(event({ type: "kds.ticket.updated", stationId: STATION }));
    await notify(event({ type: "print_job.created", deviceId: AGENT_DEVICE }));
    await settle();

    expect(waiter.events.map((e) => e.type)).toEqual(["table.updated", "kds.ticket.updated"]);
    expect(kitchen.events.map((e) => e.type)).toEqual(["table.updated", "kds.ticket.updated"]);
    expect(agent.events.map((e) => e.type)).toEqual(["print_job.created"]);
    expect(other.events).toEqual([]);
  });

  it("ignores malformed payloads", async () => {
    const waiter = await client("waiter");
    await notify("not json");
    await notify(JSON.stringify({ type: "table.updated" }));
    await settle();
    expect(waiter.events).toEqual([]);
  });

  it("denyAll refuses every handshake", async () => {
    expect(await denyAll({} as never)).toBeNull();
  });
});
