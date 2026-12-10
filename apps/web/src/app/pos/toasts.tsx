"use client";

import type { OpenOrderSummary } from "@pos/contracts/pos";
import { BellRing, CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** A toast: a short bold headline and, below it, one small detail line. */
export type Notice = { kind: "error" | "ok"; text: string; detail?: string } | null;

/** The current toast; it fades on its own (ok after 3 s, errors after 5 s). */
export function useNotice() {
  const [notice, setNotice] = useState<Notice>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.kind === "ok" ? 3000 : 5000);
    return () => clearTimeout(t);
  }, [notice]);
  return [notice, setNotice] as const;
}

/**
 * Toasts (owner 2026-12-09): top right, over the screen, never moving the
 * layout. No close button: they fade on their own and taps go through them.
 */
export function NoticeToast({ notice }: { notice: Notice }) {
  return (
    <div
      role={notice?.kind === "error" ? "alert" : "status"}
      className="pointer-events-none fixed top-20 right-4 z-50 flex w-[min(20rem,calc(100vw-2rem))] justify-end"
    >
      {notice && (
        <p
          key={`${notice.text}|${notice.detail ?? ""}`}
          data-testid="toast"
          className={`toast-in flex min-h-20 w-auto max-w-full min-w-56 items-center gap-3 rounded-xl px-4 py-4 shadow-lg ${
            notice.kind === "error" ? "bg-destructive text-white" : "bg-ink text-ink-foreground"
          }`}
        >
          {notice.kind === "error" ? (
            <CircleAlert className="size-6 shrink-0" aria-hidden="true" />
          ) : (
            <CircleCheck className="size-6 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-base leading-snug font-bold">{notice.text}</span>
            {notice.detail && (
              <span className="block truncate text-sm opacity-85">{notice.detail}</span>
            )}
          </span>
        </p>
      )}
    </div>
  );
}

/**
 * Owner 2026-12-10: a dine-in order the kitchen finished shows an alert now
 * and again every minute (for 10 s each time) until the kitchen marks it served.
 */
export function useReadyAlert(orders: readonly OpenOrderSummary[]) {
  const ready = orders.filter((o) => o.type === "dine_in" && o.kitchenReady.length > 0);
  const readyKey = ready.map((o) => o.id).join(",");
  const [shown, setShown] = useState(false);
  const seen = useRef<string[]>([]);
  useEffect(() => {
    const ids = readyKey ? readyKey.split(",") : [];
    const fresh = ids.some((id) => !seen.current.includes(id));
    seen.current = ids;
    if (ids.length === 0) {
      setShown(false);
      return;
    }
    if (fresh) setShown(true);
    const every = setInterval(() => setShown(true), 60_000);
    return () => clearInterval(every);
  }, [readyKey]);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(false), 10_000);
    return () => clearTimeout(t);
  }, [shown]);
  return { ready, shown, hide: () => setShown(false) };
}

/**
 * Top-centre column for the alerts that need someone to act (food ready, guests'
 * calls and QR orders), so several never cover each other.
 */
export function AlertStack({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed top-20 left-1/2 z-50 flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
      {children}
    </div>
  );
}

/**
 * Shows an alert now, again every `everyMs` while `key` is not empty, for
 * `showMs` each time, and at once whenever something new joins it.
 */
export function useRepeatingAlert(key: string, everyMs: number, showMs: number) {
  const [shown, setShown] = useState(false);
  const seen = useRef<string[]>([]);
  useEffect(() => {
    const ids = key ? key.split(",") : [];
    const fresh = ids.some((id) => !seen.current.includes(id));
    seen.current = ids;
    if (ids.length === 0) {
      setShown(false);
      return;
    }
    if (fresh) setShown(true);
    const every = setInterval(() => setShown(true), everyMs);
    return () => clearInterval(every);
  }, [key, everyMs]);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(false), showMs);
    return () => clearTimeout(t);
  }, [shown, showMs]);
  return shown;
}

/** The green "food is ready" alert; a tap opens the order, or the floor plan for several. */
export function ReadyToast({
  orders,
  onOpen,
}: {
  orders: readonly OpenOrderSummary[];
  onOpen: () => void;
}) {
  const one = orders.length === 1 ? orders[0]! : null;
  return (
    <div>
      <button
        type="button"
        data-testid="ready-toast"
        onClick={onOpen}
        className="toast-in flex min-h-20 w-full items-center gap-3 rounded-xl bg-emerald-600 px-4 py-4 text-left text-white shadow-lg ring-4 ring-emerald-300"
      >
        <BellRing className="size-7 shrink-0 animate-bounce" aria-hidden="true" />
        <span className="min-w-0 flex-1" role="alert">
          <span className="block text-lg leading-snug font-bold">
            {one ? `${one.label} is ready` : `${orders.length} tables are ready`}
          </span>
          <span className="block truncate text-sm opacity-90">
            {one
              ? `Order ${one.number} · ${one.kitchenReady.join(" & ")} · serve it now`
              : orders.map((o) => o.label.replace(/^Table /, "T")).join(", ")}
          </span>
        </span>
      </button>
    </div>
  );
}
