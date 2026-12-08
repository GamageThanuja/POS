"use client";

import { useOnline } from "@/lib/use-online";

export function OnlinePill() {
  const online = useOnline();
  return (
    <span
      className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold text-white ${
        online ? "bg-green-700" : "bg-red-700"
      }`}
      role="status"
    >
      <span className="size-2.5 rounded-full bg-white" aria-hidden="true" />
      {online ? "Online" : "Offline"}
    </span>
  );
}
