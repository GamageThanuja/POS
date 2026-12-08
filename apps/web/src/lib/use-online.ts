"use client";

import { useEffect, useState } from "react";

/** Online = the browser has a network and the server's liveness endpoint answers. */
export function useOnline(pollMs = 15_000): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (!navigator.onLine) return alive && setOnline(false);
      try {
        const r = await fetch("/api/health", { cache: "no-store" });
        if (alive) setOnline(r.ok);
      } catch {
        if (alive) setOnline(false);
      }
    };
    void check();
    const t = setInterval(() => void check(), pollMs);
    const on = () => void check();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, [pollMs]);
  return online;
}
