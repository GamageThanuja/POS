"use client";

import { useEffect, useState } from "react";

const TZ = "Asia/Colombo"; // NFR-09
const time = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** "12:41" and "Saturday, 5 December 2026" in Asia/Colombo (W1). Rendered after mount to avoid hydration drift. */
export function WallClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="min-h-32">
      {now && (
        <>
          <p className="text-7xl font-light tabular-nums sm:text-8xl">{time.format(now)}</p>
          <p className="mt-3 text-xl opacity-80">{date.format(now).replace(/^(\w+) /, "$1, ")}</p>
        </>
      )}
    </div>
  );
}
