"use client";

import { useEffect, useState } from "react";

/**
 * Seconds left until `until` (0 when passed or null), ticking every second.
 * Starts at 0 and is computed after mount, so server and client render the same.
 */
export function useCountdown(until: Date | null): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const calc = () => (until ? Math.max(0, Math.ceil((until.getTime() - Date.now()) / 1000)) : 0);
    setLeft(calc());
    if (!until) return;
    const t = setInterval(() => setLeft(calc()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return left;
}

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
