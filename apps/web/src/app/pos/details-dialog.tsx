"use client";

import type { OrderType, PosArea, PosMenu } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState } from "react";
import { missingDetails, TYPE_LABEL, type OrderContext } from "./model";

const field =
  "h-12 w-full rounded-md border-2 bg-background px-3 text-base outline-none focus-visible:border-blue-700";

/**
 * Order type and who it is for: a table and guests (dine-in), a name
 * (takeaway), name, phone and address (delivery). Tapping a busy table opens
 * its running order instead.
 */
export function DetailsDialog({
  initial,
  areas,
  menu,
  lockType,
  onSave,
  onOpenOrder,
  onClose,
}: {
  initial: OrderContext;
  areas: PosArea[];
  menu: PosMenu;
  /** The order exists: its type and table can't change here. */
  lockType: boolean;
  onSave: (ctx: OrderContext) => void;
  onOpenOrder: (orderId: string) => void;
  onClose: () => void;
}) {
  const [ctx, setCtx] = useState<OrderContext>(initial);
  const [area, setArea] = useState(() => {
    const withTable = areas.find((a) => a.tables.some((t) => t.id === initial.tableId));
    return (withTable ?? areas[0])?.id ?? "";
  });
  const missing = missingDetails(ctx);
  const set = (patch: Partial<OrderContext>) => setCtx((c) => ({ ...c, ...patch }));
  const tables = areas.find((a) => a.id === area)?.tables ?? [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl" aria-describedby="details-help">
        <DialogTitle className="text-2xl font-bold">Order details</DialogTitle>
        <DialogDescription id="details-help" className="text-muted-foreground">
          Choose the order type, then the table or the customer.
        </DialogDescription>

        {!lockType && (
          <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Order type">
            {(["dine_in", "takeaway", "delivery"] as OrderType[]).map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={ctx.type === t}
                onClick={() => set({ type: t })}
                className={`h-14 rounded-lg border-2 text-lg font-bold ${
                  ctx.type === t ? "bg-primary text-primary-foreground" : "bg-background"
                }`}
              >
                {TYPE_LABEL[t]}
              </button>
            ))}
          </div>
        )}

        {ctx.type === "dine_in" && !lockType && (
          <div className="mt-5">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Area">
              {areas.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="tab"
                  aria-selected={a.id === area}
                  onClick={() => setArea(a.id)}
                  className={`h-11 rounded-full border-2 px-4 font-semibold ${
                    a.id === area ? "bg-zinc-800 text-white" : "bg-background"
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6">
              {tables.map((t) => {
                const busy = t.status !== "free";
                const picked = ctx.tableId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={picked}
                    aria-label={`Table ${t.name}${busy ? ", open order" : ""}`}
                    onClick={() =>
                      busy && t.currentOrderId
                        ? onOpenOrder(t.currentOrderId)
                        : set({ tableId: t.id, tableName: t.name })
                    }
                    className={`flex h-16 flex-col items-center justify-center rounded-lg border-2 text-lg font-bold ${
                      picked
                        ? "border-blue-700 bg-blue-50 dark:bg-blue-950"
                        : busy
                          ? "border-amber-600 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
                          : "bg-background"
                    }`}
                  >
                    {t.name}
                    <span className="text-xs font-normal">
                      {busy ? "Open order" : `${t.seats} seats`}
                    </span>
                  </button>
                );
              })}
            </div>
            <label className="mt-4 flex items-center gap-3 text-base font-semibold">
              Guests
              <input
                className={`${field} w-24`}
                inputMode="numeric"
                value={ctx.guests ?? ""}
                onChange={(e) => {
                  const n = Number(e.target.value.replace(/\D/g, ""));
                  set(n > 0 ? { guests: Math.min(n, 99) } : { guests: undefined });
                }}
              />
            </label>
          </div>
        )}

        {ctx.type !== "dine_in" && (
          <div className="mt-5 grid gap-3">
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
            {ctx.type === "delivery" && (
              <>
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
              </>
            )}
          </div>
        )}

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
