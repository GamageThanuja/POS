"use client";

import type { OpenOrderSummary } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { hhmm, rs } from "@/lib/format";

/** Running orders on every terminal: pick one up to add a round or take payment. */
export function OpenOrdersDialog({
  orders,
  onPick,
  onClose,
}: {
  orders: OpenOrderSummary[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl" aria-describedby="open-orders-help">
        <DialogTitle className="text-2xl font-bold">Open orders</DialogTitle>
        <DialogDescription id="open-orders-help" className="text-muted-foreground">
          {orders.length === 0 ? "No orders are open." : "Tap an order to open it."}
        </DialogDescription>
        <ul className="mt-4 flex flex-col gap-2">
          {orders.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => onPick(o.id)}
                className="bg-background flex min-h-16 w-full items-center justify-between gap-3 rounded-lg border-2 px-4 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900"
              >
                <span>
                  <span className="block text-lg font-bold">{o.label}</span>
                  <span className="text-muted-foreground text-sm">
                    Order {o.number} · since {hhmm(o.openedAt)}
                  </span>
                </span>
                <span className="text-lg font-bold">Rs. {rs(o.totalMinor)}</span>
              </button>
            </li>
          ))}
        </ul>
        <Button variant="secondary" size="touch" className="mt-4 w-full" onClick={onClose}>
          Close
        </Button>
      </DialogContent>
    </Dialog>
  );
}
