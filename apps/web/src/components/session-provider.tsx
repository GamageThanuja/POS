"use client";

import type { SessionInfo } from "@pos/contracts/auth";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { api, ApiClientError } from "@/lib/api-client";

interface SessionContextValue {
  session: SessionInfo;
  /** Ends the session and returns to the PIN screen (W1). */
  lock: (reason?: "manual" | "idle") => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}

const ACTIVITY = ["pointerdown", "keydown", "touchstart", "wheel"] as const;
/** While someone is using the screen, tell the server at most this often (review fix 4). */
const HEARTBEAT_MS = 30_000;

/** Fired on window when the device locks (lib/use-realtime.ts disconnects on it). */
export const LOCK_EVENT = "pos:lock";

/**
 * True from the moment the device starts locking until the next session's
 * provider mounts. Polls check it, so a screen that finishes loading during the
 * logout doesn't reach the server with the session being ended.
 */
let ending = false;
export const sessionEnding = () => ending;

/**
 * Resolves once no query is fetching. Driven by the query cache's own events, not
 * timers, so it also settles under a test's fake clock.
 */
function fetchesSettled(qc: QueryClient): Promise<void> {
  if (qc.isFetching() === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = qc.getQueryCache().subscribe(() => {
      if (qc.isFetching() > 0) return;
      unsubscribe();
      resolve();
    });
  });
}

/**
 * Holds the signed-in user and locks the device after the idle time
 * (FR-USR-02, 15 minutes since owner 2026-12-11) so the next waiter can enter their PIN.
 */
export function SessionProvider({
  initial,
  children,
}: {
  initial: SessionInfo;
  children: ReactNode;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const locking = useRef(false);
  useEffect(() => {
    ending = false;
  }, [initial.csrfToken]);

  const lock = useCallback(
    async (reason: "manual" | "idle" = "manual") => {
      if (locking.current) return;
      locking.current = true;
      ending = true;
      // Live updates stop first, so nothing refetches with the ended session.
      window.dispatchEvent(new Event(LOCK_EVENT));
      // A poll already on its way would otherwise reach the server after the logout.
      await fetchesSettled(qc);
      try {
        await api("/api/auth/logout", { body: { reason }, csrf: initial.csrfToken });
      } catch {
        // The server ends idle sessions itself; the PIN screen is shown either way.
      }
      router.replace("/login");
      router.refresh();
    },
    [initial.csrfToken, qc, router],
  );

  useEffect(() => {
    const seconds = initial.idleLockSeconds;
    if (seconds === null) return;
    let timer = setTimeout(() => void lock("idle"), seconds * 1000);
    let lastBeat = Date.now();
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void lock("idle"), seconds * 1000);
      // The server measures idle time from requests, so screen activity must reach it
      // even while nothing else is being saved.
      if (Date.now() - lastBeat > HEARTBEAT_MS) {
        lastBeat = Date.now();
        api("/api/auth/session").catch((e: unknown) => {
          if (e instanceof ApiClientError && e.status === 401) {
            router.replace("/login");
            router.refresh();
          }
        });
      }
    };
    for (const e of ACTIVITY) window.addEventListener(e, reset, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const e of ACTIVITY) window.removeEventListener(e, reset);
    };
  }, [initial.idleLockSeconds, lock, router]);

  const value = useMemo(() => ({ session: initial, lock }), [initial, lock]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
