"use client";

import type { SessionInfo } from "@pos/contracts/auth";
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
 * Holds the signed-in user and locks the device after the idle time
 * (FR-USR-02, default 2 minutes) so the next waiter can enter their PIN.
 */
export function SessionProvider({
  initial,
  children,
}: {
  initial: SessionInfo;
  children: ReactNode;
}) {
  const router = useRouter();
  const locking = useRef(false);

  const lock = useCallback(
    async (reason: "manual" | "idle" = "manual") => {
      if (locking.current) return;
      locking.current = true;
      // Live updates stop first, so nothing refetches with the ended session.
      window.dispatchEvent(new Event(LOCK_EVENT));
      try {
        await api("/api/auth/logout", { body: { reason }, csrf: initial.csrfToken });
      } catch {
        // The server ends idle sessions itself; the PIN screen is shown either way.
      }
      router.replace("/login");
      router.refresh();
    },
    [initial.csrfToken, router],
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
