"use client";

import { Button } from "@pos/ui/components/button";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

/**
 * Light / dark switch. Both icons render and CSS shows the right one, so the
 * server markup matches whatever theme the browser restores.
 */
export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button
      size="touch"
      variant="secondary"
      aria-label="Switch between light and dark mode"
      title="Light / dark mode"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <Moon className="dark:hidden" aria-hidden="true" />
      <Sun className="hidden dark:block" aria-hidden="true" />
    </Button>
  );
}
