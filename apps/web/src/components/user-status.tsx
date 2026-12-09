"use client";

import { useSession } from "@/components/session-provider";
import { useOnline } from "@/lib/use-online";

/** Owner 2026-12-10: who is logged in and whether the device is online, in one bordered chip mid-header. */
export function UserStatus() {
  const { session } = useSession();
  const online = useOnline();
  return (
    <div
      role="status"
      data-testid="user-status"
      className="border-ink-foreground/40 flex h-11 items-center gap-3 rounded-full border px-4"
    >
      <span className="flex items-center gap-1.5 text-sm font-semibold">
        <span
          aria-hidden="true"
          className={`size-2.5 rounded-full ${online ? "bg-emerald-400" : "bg-red-400"}`}
        />
        {online ? "Online" : "Offline"}
      </span>
      <span aria-hidden="true" className="bg-ink-foreground/40 h-5 w-px" />
      <strong className="text-base whitespace-nowrap">{session.user.name}</strong>
    </div>
  );
}
