"use client";

import type { OrderType, OrderView } from "@pos/contracts/pos";
import type { TotalsResult } from "@pos/core/pricing";
import { Bike, Menu, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { rs } from "@/lib/format";
import { discountLabel, TYPE_LABEL } from "./model";

const TYPE_ICON: Record<OrderType, typeof Bike> = {
  dine_in: UtensilsCrossed,
  takeaway: ShoppingBag,
  delivery: Bike,
};

/** FR-ORD-16: the running total in URS §9 order (subtotal → discounts → service → tax → delivery). */
export function OrderTotals({
  totals,
  order,
  serviceChargePercent,
}: {
  totals: TotalsResult;
  order: OrderView | null;
  serviceChargePercent: string | null;
}) {
  return (
    <div className="border-t p-3" aria-label="Totals">
      <TotalRow label="Subtotal" value={totals.subtotalMinor} />
      {totals.lineDiscountMinor > 0n && (
        <TotalRow label="Line discounts" value={-totals.lineDiscountMinor} />
      )}
      {totals.billDiscountMinor > 0n && order?.billDiscount && (
        <TotalRow
          label={`Discount ${discountLabel(order.billDiscount, rs)} · ${order.billDiscount.reason}`}
          value={-totals.billDiscountMinor}
        />
      )}
      {totals.serviceChargeMinor > 0n && (
        <TotalRow
          label={`Service charge ${serviceChargePercent ?? ""}%`}
          value={totals.serviceChargeMinor}
        />
      )}
      {totals.taxes
        .filter((t) => t.amountMinor > 0n)
        .map((t) => (
          <TotalRow
            key={t.id}
            label={t.inclusive ? `${t.name} (incl.)` : t.name}
            value={t.amountMinor}
          />
        ))}
      {totals.deliveryChargeMinor > 0n && (
        <TotalRow label="Delivery" value={totals.deliveryChargeMinor} />
      )}
      {totals.roundingMinor !== 0n && <TotalRow label="Rounding" value={totals.roundingMinor} />}
      <div className="mt-1 flex items-baseline justify-between">
        <span className="text-2xl font-bold">Total</span>
        <span className="text-3xl font-bold" data-testid="total">
          Rs. {rs(totals.totalMinor)}
        </span>
      </div>
    </div>
  );
}

/**
 * Owner request 2026-12-09: order type and More as four tiles in their own
 * band under the totals. A sent order keeps its type, so the switch then only
 * shows it.
 */
export function OrderTypeBar({
  type,
  locked,
  onChoose,
  onMore,
}: {
  type: OrderType;
  locked: boolean;
  onChoose: (type: OrderType) => void;
  onMore: () => void;
}) {
  return (
    <div className="border-t p-3">
      <div className="grid grid-cols-2 gap-3">
        <div role="radiogroup" aria-label="Order type" className="contents">
          {(["dine_in", "takeaway", "delivery"] as OrderType[]).map((t) => {
            const on = type === t;
            const Icon = TYPE_ICON[t];
            return (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={locked && !on}
                onClick={() => !locked && onChoose(t)}
                className={`flex h-14 items-center justify-center gap-2 rounded-xl border-2 px-2 text-base font-bold shadow-sm transition active:scale-95 disabled:opacity-40 ${
                  on ? "border-ink bg-ink text-ink-foreground" : "bg-card hover:border-brand"
                }`}
              >
                <Icon className="size-6" aria-hidden="true" />
                {TYPE_LABEL[t]}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onMore}
          className="bg-card hover:border-brand flex h-14 items-center justify-center gap-2 rounded-xl border-2 px-2 text-base font-bold shadow-sm transition active:scale-95"
        >
          <Menu className="size-6" aria-hidden="true" />
          More
        </button>
      </div>
    </div>
  );
}

function TotalRow({ label, value }: { label: string; value: bigint }) {
  return (
    <div className="flex justify-between text-base">
      <span>{label}</span>
      <span>{rs(value)}</span>
    </div>
  );
}
