import type { MenuItem, OpenItemInput, OrderType, OrderView, PosMenu } from "@pos/contracts/pos";
import {
  computeTotals,
  type Discount,
  type TotalsConfig,
  type TotalsResult,
} from "@pos/core/pricing";
import { quantityToMilli } from "@pos/core/order";

/** Lines tapped in but not sent yet (W5 "NOT SENT"). Prices here are a preview; the server reprices. */
export interface DraftLine {
  id: string;
  /** Null for an open item (FR-ORD-23). */
  itemId: string | null;
  name: string;
  qty: number;
  addonOptionIds: string[];
  /** Add-on names, or a combo's chosen parts, shown under the line. */
  addonNames: string[];
  /** FR-ORD-05: the chosen item per combo group. */
  comboItemIds: string[];
  open?: OpenItemInput;
  unitPriceMinor: bigint;
  taxGroupId: string;
  note: string;
}

/** Who and where the order is for, before it exists on the server. */
export interface OrderContext {
  type: OrderType;
  tableId?: string;
  tableName?: string;
  guests?: number;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryZone?: string;
}

export const TYPE_LABEL: Record<OrderType, string> = {
  dine_in: "Dine-in",
  takeaway: "Takeaway",
  delivery: "Delivery",
};

export function totalsConfig(menu: PosMenu): TotalsConfig {
  return {
    serviceCharge: menu.totals.serviceCharge,
    taxes: menu.totals.taxes,
    roundingIncrementMinor: BigInt(menu.totals.roundingIncrementMinor),
  };
}

export function unitPriceFor(
  menu: PosMenu,
  item: MenuItem,
  type: OrderType,
  addonOptionIds: readonly string[],
): bigint {
  const extras = menu.addonGroups
    .flatMap((g) => g.options)
    .filter((o) => addonOptionIds.includes(o.id))
    .reduce((sum, o) => sum + BigInt(o.priceMinor), 0n);
  return BigInt(item.prices[type]) + extras;
}

/** A combo's price for the type plus the extras of its chosen parts (FR-ORD-05). */
export function comboPriceFor(
  menu: PosMenu,
  item: MenuItem,
  type: OrderType,
  comboItemIds: readonly string[],
): bigint {
  const extras = (menu.combos[item.id] ?? [])
    .flatMap((g) => g.choices)
    .filter((c) => comboItemIds.includes(c.itemId))
    .reduce((sum, c) => sum + BigInt(c.extraMinor), 0n);
  return BigInt(item.prices[type]) + extras;
}

export function wireDiscount(
  d: { kind: "percent" | "amount"; value: string } | null,
): Discount | null {
  if (!d) return null;
  return d.kind === "percent"
    ? { kind: "percent", percent: d.value }
    : { kind: "amount", amountMinor: BigInt(d.value) };
}

export function deliveryChargeFor(menu: PosMenu, ctx: OrderContext): bigint {
  if (ctx.type !== "delivery") return 0n;
  if (menu.delivery.mode === "fixed") return BigInt(menu.delivery.chargeMinor);
  const zone = menu.delivery.zones.find((z) => z.name === ctx.deliveryZone);
  return zone ? BigInt(zone.chargeMinor) : 0n;
}

/** The bill as it will be once the drafts are sent: same engine as the server (@pos/core). */
export function previewTotals(
  menu: PosMenu,
  ctx: OrderContext,
  order: OrderView | null,
  drafts: readonly DraftLine[],
): TotalsResult {
  const sent = (order?.lines ?? [])
    .filter((l) => l.status !== "voided")
    .map((l) => ({
      id: l.id,
      qtyMilli: quantityToMilli(l.quantity),
      unitPriceMinor: BigInt(l.unitPriceMinor),
      taxGroupId: l.taxGroupId,
      discount: wireDiscount(l.discount),
    }));
  const fresh = drafts.map((d) => ({
    id: d.id,
    qtyMilli: BigInt(d.qty) * 1000n,
    unitPriceMinor: d.unitPriceMinor,
    taxGroupId: d.taxGroupId,
  }));
  return computeTotals({
    orderType: order?.type ?? ctx.type,
    lines: [...sent, ...fresh],
    billDiscount: wireDiscount(order?.billDiscount ?? null),
    deliveryChargeMinor: order
      ? BigInt(order.totals.deliveryChargeMinor)
      : deliveryChargeFor(menu, ctx),
    config: totalsConfig(menu),
  });
}

/** What still has to be filled in before the order can be sent (DB rules on orders). */
export function missingDetails(ctx: OrderContext): string | null {
  if (ctx.type === "dine_in" && !ctx.tableId) return "Choose a table";
  if (ctx.type === "delivery" && !ctx.customerName?.trim()) return "Enter the customer's name";
  if (ctx.type === "delivery" && (!ctx.customerPhone?.trim() || !ctx.deliveryAddress?.trim()))
    return "Enter the phone number and the address";
  return null;
}

/** "10%" or "Rs. 200.00" */
export function discountLabel(
  d: { kind: "percent" | "amount"; value: string },
  rs: (m: bigint) => string,
) {
  return d.kind === "percent" ? `${d.value}%` : `Rs. ${rs(BigInt(d.value))}`;
}

export function contextFromOrder(o: OrderView): OrderContext {
  return {
    type: o.type,
    ...(o.table ? { tableId: o.table.id, tableName: o.table.name } : {}),
    ...(o.guests ? { guests: o.guests } : {}),
    ...(o.customerName ? { customerName: o.customerName } : {}),
  };
}

/** FR-KIT-13: the kitchen status a waiter sees (docs/plans/M6.md). */
export const KITCHEN_LABEL: Record<"new" | "cooking" | "ready" | "served", string> = {
  new: "Waiting for kitchen",
  cooking: "Cooking",
  ready: "Ready to serve",
  served: "Served",
};
export const KITCHEN_BADGE: Record<"new" | "cooking" | "ready" | "served", string> = {
  new: "bg-muted text-muted-foreground",
  cooking: "bg-amber-200 text-black",
  ready: "bg-emerald-600 text-white",
  served: "bg-secondary text-secondary-foreground",
};
