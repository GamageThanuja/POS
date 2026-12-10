"use client";

import type { RealtimeEvent } from "@pos/contracts/events";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { io } from "socket.io-client";
import { LOCK_EVENT } from "@/components/session-provider";

/**
 * FR-TBL-05: table and order changes reach every device within 2 seconds.
 * `url` is REALTIME_PUBLIC_URL: "same-origin" behind Caddy, the realtime
 * service's own URL under `pnpm dev`, or null without one (polling only).
 * Events carry ids only; this refetches what they touch. After a reconnect it
 * refetches everything, since events may have been missed (CLAUDE.md:
 * clients reconcile from server state). Polling in the queries stays as the
 * fallback when realtime is down.
 */
export function useRealtime(url: string | null) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!url) return;
    const socket =
      url === "same-origin"
        ? io({ path: "/socket.io" })
        : // Straight to the service: WebSocket only, which needs no CORS; the
          // session cookies go along because the host is the same.
          io(url, { path: "/socket.io", transports: ["websocket"], withCredentials: true });
    // Closing a socket that is still connecting makes the browser log an error,
    // so a stop before the connection is up waits for it (or for its failure).
    let stopped = false;
    const stop = () => {
      stopped = true;
      if (socket.connected) socket.disconnect();
    };
    window.addEventListener(LOCK_EVENT, stop);
    let connectedBefore = false;
    socket.on("connect", () => {
      if (stopped) return void socket.disconnect();
      if (connectedBefore) void qc.invalidateQueries();
      connectedBefore = true;
    });
    socket.on("connect_error", () => {
      if (stopped) socket.disconnect();
    });
    // One change fires several events (order, tables, tickets): refetch once per burst.
    const pending = new Map<string, readonly unknown[]>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const touch = (...keys: (readonly unknown[])[]) => {
      for (const k of keys) pending.set(JSON.stringify(k), k);
      timer ??= setTimeout(() => {
        timer = undefined;
        for (const queryKey of pending.values()) void qc.invalidateQueries({ queryKey });
        pending.clear();
      }, 150);
    };
    socket.on("event", (e: RealtimeEvent) => {
      if (stopped) return;
      switch (e.type) {
        case "table.updated":
          touch(["tables"]);
          break;
        case "order.updated":
          touch(["orders"], ["tables"], ["order", e.entityId]);
          break;
        case "kds.ticket.updated":
          // The KDS, and the kitchen status on orders and the floor plan (M6).
          touch(["kds"], ["orders"], ["order"], ["tables"]);
          break;
        case "item.availability":
          touch(["menu"], ["kds"]);
          break;
        case "qr.updated":
          // P2-QR: a guest's order or call; loading the list also sends queued rounds.
          touch(["qr"]);
          break;
        default:
          break;
      }
    });
    return () => {
      window.removeEventListener(LOCK_EVENT, stop);
      clearTimeout(timer);
      stop();
    };
  }, [qc, url]);
}
