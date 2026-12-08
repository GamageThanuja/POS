"use client";

import type { PosMenu } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState } from "react";
import { missingDetails, type OrderContext } from "./model";

const field =
  "h-12 w-full rounded-md border-2 bg-card px-3 text-base font-normal outline-none focus-visible:border-brand";

/**
 * Who a delivery goes to: name, phone, address and zone (FR-ORD-14). Dine-in
 * picks its table on the floor plan; takeaway needs nothing (it goes by its
 * order number).
 */
export function DeliveryDialog({
  initial,
  menu,
  onSave,
  onClose,
}: {
  initial: OrderContext;
  menu: PosMenu;
  onSave: (ctx: OrderContext) => void;
  onClose: () => void;
}) {
  const [ctx, setCtx] = useState<OrderContext>({ ...initial, type: "delivery" });
  const missing = missingDetails(ctx);
  const set = (patch: Partial<OrderContext>) => setCtx((c) => ({ ...c, ...patch }));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl" aria-describedby="delivery-help">
        <DialogTitle className="text-2xl font-bold">Delivery</DialogTitle>
        <DialogDescription id="delivery-help" className="text-muted-foreground">
          Who and where the order goes to.
        </DialogDescription>
        <div className="mt-4 grid gap-3">
          <label className="grid gap-1 font-semibold">
            Customer name
            <input
              className={field}
              autoFocus
              maxLength={80}
              value={ctx.customerName ?? ""}
              onChange={(e) => set({ customerName: e.target.value })}
            />
          </label>
          <label className="grid gap-1 font-semibold">
            Phone
            <input
              className={field}
              inputMode="tel"
              maxLength={20}
              value={ctx.customerPhone ?? ""}
              onChange={(e) => set({ customerPhone: e.target.value })}
            />
          </label>
          <label className="grid gap-1 font-semibold">
            Address
            <input
              className={field}
              maxLength={200}
              value={ctx.deliveryAddress ?? ""}
              onChange={(e) => set({ deliveryAddress: e.target.value })}
            />
          </label>
          {menu.delivery.mode === "zone" && (
            <label className="grid gap-1 font-semibold">
              Zone
              <select
                className={field}
                value={ctx.deliveryZone ?? ""}
                onChange={(e) => set({ deliveryZone: e.target.value })}
              >
                <option value="">Choose…</option>
                {menu.delivery.zones.map((z) => (
                  <option key={z.name} value={z.name}>
                    {z.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p role="status" className="text-muted-foreground mt-4 min-h-6">
          {missing}
        </p>
        <div className="mt-2 grid grid-cols-[1fr_2fr] gap-3">
          <Button variant="secondary" size="touch" onClick={onClose}>
            Cancel
          </Button>
          <Button size="touch" disabled={missing !== null} onClick={() => onSave(ctx)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
