import type { Socket as NetSocket } from "node:net";
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from "node:http";
import type { Logger } from "@pos/config/logger";
import { REALTIME_CHANNEL, parseEventPayload, room, roomsFor } from "@pos/contracts/events";
import type postgres from "postgres";
import { Server, type Socket } from "socket.io";

/** Who is on the other end of a socket. Rooms are derived from this, never from the client. */
export interface Principal {
  kind: "staff" | "kds" | "print-agent";
  tenantId: string;
  outletId: string;
  deviceId?: string;
  stationIds: string[];
}

export type Authenticate = (handshake: Socket["handshake"]) => Promise<Principal | null>;

/**
 * Refuses every connection. Used until session and device-token verification
 * land in M2 (sessions) and M7 (print-agent tokens), so no unauthenticated
 * client can ever join a room.
 */
export const denyAll: Authenticate = async () => null;

export interface RealtimeServerOptions {
  sql: postgres.Sql;
  authenticate: Authenticate;
  log: Logger;
  /** Allowed browser origin (APP_URL). Sockets from other origins are rejected. */
  origin: string;
}

export interface RealtimeServer {
  http: HttpServer;
  io: Server;
  /** Resolves once LISTEN is active. */
  ready: Promise<void>;
  isListening: () => boolean;
  close: () => Promise<void>;
}

export function createRealtimeServer(opts: RealtimeServerOptions): RealtimeServer {
  let listening = false;
  const sockets = new Set<NetSocket>();

  const http = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.url === "/health" && req.method === "GET") {
      const ok = listening;
      res.writeHead(ok ? 200 : 503, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(
        JSON.stringify({
          status: ok ? "ok" : "starting",
          service: "realtime",
          clients: io.engine.clientsCount,
        }),
      );
      return;
    }
    // Socket.IO handles its own path; anything else is unknown.
    if (!req.url?.startsWith("/socket.io")) {
      res.writeHead(404).end();
    }
  });
  http.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });

  const io = new Server(http, {
    path: "/socket.io",
    serveClient: false,
    cors: { origin: opts.origin, credentials: true },
    // Tablets on flaky Wi-Fi: recover missed events after short drops (FR-TBL-05).
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60_000 },
  });

  io.use(async (socket, next) => {
    try {
      const principal = await opts.authenticate(socket.handshake);
      if (!principal) return next(new Error("unauthorized"));
      socket.data.principal = principal;
      next();
    } catch (err) {
      opts.log.error({ err }, "socket authentication failed");
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const p = socket.data.principal as Principal;
    const rooms =
      p.kind === "print-agent" && p.deviceId
        ? [room.device(p.deviceId)]
        : [
            room.outlet(p.outletId),
            ...p.stationIds.map(room.station),
            ...(p.deviceId ? [room.device(p.deviceId)] : []),
          ];
    void socket.join(rooms);
    opts.log.debug({ kind: p.kind, deviceId: p.deviceId, rooms: rooms.length }, "socket connected");
  });

  const ready = opts.sql
    .listen(
      REALTIME_CHANNEL,
      (payload) => {
        const event = parseEventPayload(payload);
        if (!event) {
          opts.log.warn("ignored malformed realtime payload");
          return;
        }
        // One emit to the union of rooms: a socket in several rooms gets the event once.
        io.to(roomsFor(event)).emit("event", event);
      },
      () => {
        listening = true;
        opts.log.info({ channel: REALTIME_CHANNEL }, "listening for database events");
      },
    )
    .then(() => undefined);

  return {
    http,
    io,
    ready,
    isListening: () => listening,
    close: async () => {
      listening = false;
      await new Promise<void>((resolve) => io.close(() => resolve()));
      for (const s of sockets) s.destroy();
      await opts.sql.end({ timeout: 5 });
    },
  };
}
