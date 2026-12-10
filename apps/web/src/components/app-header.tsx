"use client";

import { Button } from "@pos/ui/components/button";
import { LogOut } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserStatus } from "@/components/user-status";

/**
 * The header of the POS and the kitchen screen (owner 2026-12-10): screen
 * actions on the left, who is logged in and whether online in the middle,
 * then the screen's own controls, the theme and Log out on the right.
 */
export function AppHeader({
  left,
  right,
  onLogOut,
}: {
  left?: React.ReactNode;
  right?: React.ReactNode;
  onLogOut: () => void;
}) {
  return (
    <header className="border-brand bg-ink text-ink-foreground grid min-h-16 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b-4 px-4 py-2">
      <div className="flex flex-wrap items-center gap-3">{left}</div>
      <UserStatus />
      <div className="flex items-center justify-end gap-3">
        {right}
        <ThemeToggle />
        <Button size="touch" variant="secondary" onClick={onLogOut}>
          <LogOut aria-hidden="true" /> Log out
        </Button>
      </div>
    </header>
  );
}
