"use client";

import { Delete } from "lucide-react";
import { useEffect } from "react";
import { cn } from "../lib/utils";

/**
 * PIN keypad (W1 login, W6 manager approval, device pairing). 4 digits (owner 2026-12-10)
 * (FR-USR-01). Keys are ≥ 56 px touch targets; a physical keyboard works too.
 * The PIN itself is never rendered, only dots.
 */
export interface PinPadProps {
  value: string;
  onChange: (value: string) => void;
  /** Enter on a physical keyboard. */
  onSubmit?: () => void;
  maxLength?: number;
  disabled?: boolean;
  /** "grid": 3 × 4 with Clear and ⌫ (W1). "row": two rows of five digits (W6). */
  layout?: "grid" | "row";
  /** Listen to the physical keyboard anywhere on the page (one pad per screen). */
  captureKeyboard?: boolean;
  label?: string;
  className?: string;
}

export function PinPad({
  value,
  onChange,
  onSubmit,
  maxLength = 4,
  disabled = false,
  layout = "grid",
  captureKeyboard = false,
  label = "PIN",
  className,
}: PinPadProps) {
  const press = (d: string) => {
    if (!disabled && value.length < maxLength) onChange(value + d);
  };
  const back = () => !disabled && onChange(value.slice(0, -1));
  const clear = () => !disabled && onChange("");

  useEffect(() => {
    if (!captureKeyboard || disabled) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        if (value.length < maxLength) onChange(value + e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        onChange(value.slice(0, -1));
      } else if (e.key === "Escape") {
        onChange("");
      } else if (e.key === "Enter" && onSubmit) {
        e.preventDefault();
        onSubmit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [captureKeyboard, disabled, value, maxLength, onChange, onSubmit]);

  const dots = Math.max(4, value.length);
  const key =
    "flex items-center justify-center rounded-lg border-2 border-border bg-background text-2xl font-medium select-none transition-colors hover:bg-accent active:bg-primary active:text-primary-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60";
  const digits =
    layout === "grid"
      ? ["1", "2", "3", "4", "5", "6", "7", "8", "9"]
      : ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

  return (
    <div className={cn("flex flex-col items-center gap-5", className)}>
      <div className="flex h-6 items-center gap-4" aria-hidden="true">
        {Array.from({ length: dots }, (_, i) => (
          <span
            key={i}
            className={cn(
              "border-foreground size-4 rounded-full border-2",
              i < value.length ? "bg-foreground" : "bg-transparent",
            )}
          />
        ))}
      </div>
      <p className="sr-only" aria-live="polite">
        {label}: {value.length} digits entered
      </p>
      <div
        role="group"
        aria-label={`${label} keypad`}
        className={cn("grid gap-3", layout === "grid" ? "grid-cols-3" : "grid-cols-5")}
      >
        {digits.map((d) => (
          <button
            key={d}
            type="button"
            className={cn(key, layout === "grid" ? "h-16 w-24" : "h-14 w-16")}
            onClick={() => press(d)}
            disabled={disabled}
          >
            {d}
          </button>
        ))}
        {layout === "grid" && (
          <>
            <button
              type="button"
              className={cn(key, "h-16 w-24 text-lg")}
              onClick={clear}
              disabled={disabled}
            >
              Clear
            </button>
            <button
              type="button"
              className={cn(key, "h-16 w-24")}
              onClick={() => press("0")}
              disabled={disabled}
            >
              0
            </button>
            <button
              type="button"
              className={cn(key, "h-16 w-24")}
              onClick={back}
              disabled={disabled}
              aria-label="Delete last digit"
            >
              <Delete className="size-7" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
