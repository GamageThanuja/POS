"use client";

import { Button } from "@pos/ui/components/button";
import { Lock } from "lucide-react";
import { OnlinePill } from "@/components/online-pill";
import { useSession } from "@/components/session-provider";

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  cashier: "Cashier",
  waiter: "Waiter",
  kitchen: "Kitchen",
};

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  hour: "2-digit",
  minute: "2-digit",
});

export function StartScreen() {
  const { session, lock } = useSession();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b px-4 py-2">
        <div className="flex items-center gap-3">
          <span className="text-lg font-bold">{session.device.name}</span>
          <OnlinePill />
        </div>
        <div className="flex items-center gap-3">
          <span className="text-base">
            <strong>{session.user.name}</strong> ·{" "}
            {ROLE_LABEL[session.user.role] ?? session.user.role}
          </span>
          <Button
            size="touch"
            variant="outline"
            className="border-2"
            onClick={() => void lock("manual")}
          >
            <Lock aria-hidden="true" /> Lock
          </Button>
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-3xl font-bold">Welcome, {session.user.name.split(" ")[0]}</h1>
        <p className="text-muted-foreground text-lg">
          {session.clockedInAt
            ? `Clocked in at ${timeFmt.format(new Date(session.clockedInAt))}.`
            : "You are not clocked in. Clock in on the PIN screen."}
        </p>
        {session.idleLockSeconds !== null && (
          <p className="text-muted-foreground">
            This device locks after {Math.round(session.idleLockSeconds / 60)} minutes without a
            tap.
          </p>
        )}
      </main>
    </div>
  );
}
