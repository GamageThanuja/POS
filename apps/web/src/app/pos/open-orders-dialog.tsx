"use client";

import type { OpenOrderSummary, OrderType } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { Search } from "lucide-react";
import { useState } from "react";
import { hhmm, rs } from "@/lib/format";
import { KITCHEN_BADGE, KITCHEN_LABEL, TYPE_LABEL } from "./model";

type Filter = "all" | OrderType;

/**
 * Running orders on every terminal: pick one up to add a round or take
 * payment. The list scrolls inside a fixed-height dialog, with filters and a
 * search, so a busy night doesn't push Close off the screen.
 */
export function OpenOrdersDialog({
  orders,
  onPick,
  onClose,
}: {
  orders: OpenOrderSummary[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const count = (f: Filter) => orders.filter((o) => f === "all" || o.type === f).length;
  const shown = orders.filter(
    (o) =>
      (filter === "all" || o.type === filter) &&
      (!q || o.label.toLowerCase().includes(q) || String(o.number).includes(q)),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex h-[min(46rem,calc(100dvh-2rem))] max-w-4xl flex-col overflow-hidden"
        aria-describedby="open-orders-help"
      >
        <DialogTitle className="text-2xl font-bold">Open orders ({orders.length})</DialogTitle>
        <DialogDescription id="open-orders-help" className="text-muted-foreground">
          {orders.length === 0 ? "No orders are open." : "Tap an order to open it."}
        </DialogDescription>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Order type" className="flex flex-wrap gap-2">
            {(["all", "dine_in", "takeaway", "delivery"] as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={`min-h-11 rounded-full border-2 px-4 text-sm font-bold ${
                  filter === f ? "border-ink bg-ink text-ink-foreground" : "bg-card"
                }`}
              >
                {f === "all" ? "All" : TYPE_LABEL[f]} ({count(f)})
              </button>
            ))}
          </div>
          <label className="bg-card ml-auto flex h-11 min-w-48 flex-1 items-center gap-2 rounded-lg border-2 px-3 sm:max-w-64">
            <Search className="text-muted-foreground size-4" aria-hidden="true" />
            <input
              className="h-full flex-1 bg-transparent outline-none"
              placeholder="Table, name or number"
              aria-label="Search open orders"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>

        <ul className="mt-3 grid min-h-0 flex-1 auto-rows-min grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => onPick(o.id)}
                className="bg-card hover:border-brand flex w-full flex-col gap-1 rounded-lg border-2 px-3 py-2 text-left"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-base font-bold">{o.label}</span>
                  <span className="shrink-0 font-bold tabular-nums">Rs. {rs(o.totalMinor)}</span>
                </span>
                <span className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground text-sm">
                    Order {o.number} · since {hhmm(o.openedAt)}
                  </span>
                  {o.kitchen && (
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold ${KITCHEN_BADGE[o.kitchen]}`}
                    >
                      {KITCHEN_LABEL[o.kitchen]}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {orders.length > 0 && shown.length === 0 && (
            <li className="text-muted-foreground col-span-full py-6 text-center">
              No open orders match.
            </li>
          )}
        </ul>
        <Button variant="secondary" size="touch" className="mt-3 w-full shrink-0" onClick={onClose}>
          Close
        </Button>
      </DialogContent>
    </Dialog>
  );
}
