"use client";

import type { MenuCategory, MenuItem, OrderType } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { ChefHat, Plus, Search, Wallet } from "lucide-react";
import { rs } from "@/lib/format";

/** The category rail between the order and the items. */
export function CategoryRail({
  categories,
  current,
  onPick,
}: {
  categories: readonly MenuCategory[];
  current: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <nav
      aria-label="Menu categories"
      className="bg-muted/40 flex gap-2 overflow-x-auto border-r p-3 lg:flex-col lg:overflow-y-auto"
    >
      {categories.map((c) => {
        const on = current === c.id;
        return (
          <button
            key={c.id}
            type="button"
            aria-current={on}
            onClick={() => onPick(c.id)}
            className={`min-h-14 shrink-0 rounded-lg border-2 px-3 text-left text-base font-bold ${
              on ? "bg-ink text-ink-foreground" : "bg-background"
            }`}
          >
            {c.name}
          </button>
        );
      })}
    </nav>
  );
}

/** Search (FR-ORD-21), Open item and the item tiles; sold-out or unavailable items are greyed. */
export function MenuItems({
  items,
  type,
  search,
  flash,
  onSearch,
  onTap,
  onOpenItem,
}: {
  items: readonly MenuItem[];
  type: OrderType;
  search: string;
  flash: string | null;
  onSearch: (q: string) => void;
  onTap: (item: MenuItem) => void;
  onOpenItem: () => void;
}) {
  return (
    <>
      <div className="flex gap-2 p-3">
        <label className="bg-background flex h-12 flex-1 items-center gap-2 rounded-lg border-2 px-3">
          <Search className="text-muted-foreground size-5" aria-hidden="true" />
          <input
            className="h-full flex-1 bg-transparent text-base outline-none"
            placeholder='Search: type "kot" for Kottu…'
            aria-label="Search the menu"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
        </label>
        <Button size="touch" variant="outline" className="h-12 border-2" onClick={onOpenItem}>
          <Plus aria-hidden="true" /> Open item
        </Button>
      </div>
      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-3 overflow-y-auto p-3 pt-0 sm:grid-cols-3 xl:grid-cols-4">
        {items.map((i) => {
          const off = i.soldOut || !i.available[type];
          return (
            <button
              key={i.id}
              type="button"
              disabled={off}
              onClick={() => onTap(i)}
              className={`flex min-h-24 flex-col justify-between rounded-lg border-2 p-3 text-left transition-colors ${
                flash === i.id ? "border-brand bg-brand-soft" : "bg-background"
              } ${off ? "opacity-50" : "hover:border-brand"}`}
            >
              <span className="text-base leading-tight font-bold">{i.name}</span>
              <span
                className={off ? "text-destructive text-sm font-bold" : "text-muted-foreground"}
              >
                {i.soldOut
                  ? "SOLD OUT"
                  : !i.available[type]
                    ? "Not for this order type"
                    : rs(i.prices[type])}
              </span>
            </button>
          );
        })}
        {items.length === 0 && (
          <p className="text-muted-foreground col-span-full">Nothing found.</p>
        )}
      </div>
    </>
  );
}

/**
 * Send to kitchen and Pay (FR-ORD-19), the same height as the cart's tile band
 * so both bottom bands line up (owner 2026-12-09). Pay waits until the order is
 * sent and the kitchen has finished it (owner 2026-12-10; the server checks too).
 */
export function SendPayBar({
  draftCount,
  busy,
  showPay,
  canPay,
  preparing,
  onSend,
  onPay,
}: {
  draftCount: number;
  busy: boolean;
  showPay: boolean;
  canPay: boolean;
  preparing: boolean;
  onSend: () => void;
  onPay: () => void;
}) {
  return (
    <div className="border-t p-3">
      <div className={`grid gap-3 ${showPay ? "grid-cols-[2fr_1fr]" : "grid-cols-1"}`}>
        <Button
          size="touch"
          className="h-[7.75rem] text-2xl"
          disabled={busy || draftCount === 0}
          onClick={onSend}
        >
          <ChefHat className="size-7" aria-hidden="true" />
          {busy ? "Sending…" : `Send to kitchen${draftCount ? ` (${draftCount})` : ""}`}
        </Button>
        {showPay && (
          <Button
            size="touch"
            className="bg-busy text-busy-foreground hover:bg-busy/85 h-[7.75rem] text-2xl"
            disabled={busy || !canPay}
            title={
              canPay
                ? undefined
                : preparing
                  ? "The kitchen is still preparing this order"
                  : "Send the order first, then open it to pay"
            }
            onClick={onPay}
          >
            <Wallet className="size-7" aria-hidden="true" />
            <span className="flex flex-col items-start leading-tight">
              Pay
              {preparing && draftCount === 0 && (
                <span data-testid="pay-waiting" className="text-sm font-semibold">
                  Kitchen still preparing
                </span>
              )}
            </span>
          </Button>
        )}
      </div>
    </div>
  );
}
