"use client";

import { Check, ChevronDown, Store } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

/**
 * Owner 2026-12-10: the stall this device works, picked in the header (POS and
 * kitchen screen). Drawn by the app, not the browser, so it looks the same on
 * a Mac, Windows or an Android tablet (a native <select> opens the system menu).
 */
export function StallSelect({
  stalls,
  value,
  onChange,
}: {
  stalls: readonly { id: string; name: string }[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = stalls.find((s) => s.id === value) ?? stalls[0];

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const show = () => {
    setActive(
      Math.max(
        0,
        stalls.findIndex((s) => s.id === current?.id),
      ),
    );
    setOpen(true);
  };
  const pick = (id: string) => {
    setOpen(false);
    button.current?.focus();
    if (id !== current?.id) onChange(id);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(stalls.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const s = stalls[active];
      if (s) pick(s.id);
    } else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={`Stall: ${current?.name ?? ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
        className="border-ink-foreground/40 bg-secondary text-secondary-foreground hover:bg-secondary/85 flex h-11 min-w-48 items-center gap-2 rounded-lg border-2 px-3 text-base font-bold"
      >
        <Store className="size-5 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate text-left">{current?.name}</span>
        <ChevronDown
          className={`ml-3 size-5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Stall"
          className="bg-popover text-popover-foreground absolute right-0 z-50 mt-2 w-full min-w-56 overflow-hidden rounded-xl border p-1 shadow-xl"
        >
          {stalls.map((s, i) => {
            const selected = s.id === current?.id;
            return (
              <li
                key={s.id}
                role="option"
                aria-selected={selected}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(s.id)}
                className={`flex h-12 cursor-pointer items-center gap-3 rounded-lg px-3 text-base font-semibold ${
                  i === active ? "bg-accent text-accent-foreground" : ""
                }`}
              >
                <span className="flex-1">{s.name}</span>
                {selected && <Check className="text-primary size-5" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
