import type { OrderType, OrderView } from "@pos/contracts/pos";
import type { FloorMode } from "./floor-plan";
import type { MoreAction } from "./order-dialogs";

/** The tables an order sits at: its own and those joined to it (FR-TBL-09). */
export const ownTableIds = (o: OrderView) => [
  ...(o.table ? [o.table.id] : []),
  ...o.linkedTables.map((t) => t.id),
];

/** What a "More" action opens or runs on the POS screen. */
export interface MoreHandlers {
  discount: () => void;
  openItem: () => void;
  priceList: () => void;
  guestBill: () => void;
  split: () => void;
  unsplit: () => void;
  floor: (mode: FloorMode) => void;
  moveItems: () => void;
  release: () => void;
  returns: () => void;
  voidOrder: () => void;
}

/**
 * W5 "More": the order's less frequent actions, each disabled with a hint
 * when it doesn't apply yet (no order, a split bill, unsent items).
 */
export function moreActions(
  s: { order: OrderView | null; type: OrderType; hasDrafts: boolean; canPay: boolean },
  h: MoreHandlers,
): MoreAction[] {
  const { order } = s;
  const split = (order?.splits.length ?? 0) > 0;
  const hasOrder = order !== null;
  const tableMode = (kind: "transfer" | "merge") =>
    order &&
    h.floor({
      kind,
      orderId: order.id,
      tableIds: ownTableIds(order),
      label: `Table ${order.table?.name ?? ""}`,
    });
  return [
    {
      label: "Bill discount",
      hint: hasOrder
        ? order.billDiscount
          ? "Change or remove"
          : "% or amount"
        : "Send the order first",
      disabled: !hasOrder,
      onClick: h.discount,
    },
    { label: "Open item", hint: "Not on the menu", onClick: h.openItem },
    {
      label: "Price list",
      hint: order?.priceList?.name ?? "Automatic",
      disabled: !hasOrder,
      onClick: h.priceList,
    },
    {
      label: "Guest bill",
      hint: order?.preBillPrinted ? "Printed · reprint" : "Pre-bill, not a receipt",
      disabled: !hasOrder || split,
      onClick: h.guestBill,
    },
    split
      ? {
          label: "Undo split",
          hint: "While no part is paid",
          disabled: order?.splits.some((p) => p.status === "paid") ?? true,
          onClick: h.unsplit,
        }
      : {
          label: "Split bill",
          hint: "By items or equally",
          disabled: !hasOrder || s.hasDrafts,
          onClick: h.split,
        },
    ...(s.type === "dine_in"
      ? [
          {
            label: "Transfer table",
            hint: order?.table ? `From ${order.table.name}` : "Send the order first",
            disabled: !hasOrder || split,
            onClick: () => tableMode("transfer"),
          },
          {
            label: "Move items",
            hint: "To another table",
            disabled: !hasOrder || split || s.hasDrafts,
            onClick: h.moveItems,
          },
          {
            label: "Merge tables",
            hint:
              (order?.linkedTables.length ?? 0) > 0
                ? `With ${order!.linkedTables.map((t) => t.name).join(", ")}`
                : "One order for a big group",
            disabled: !hasOrder || split,
            onClick: () => tableMode("merge"),
          },
          {
            label: "Release table",
            hint: "Opened by mistake",
            disabled: !hasOrder || order.lines.some((l) => l.status !== "voided"),
            onClick: h.release,
          },
        ]
      : []),
    // RET1: returns of paid bills, for the roles that take payment; always a manager PIN.
    ...(s.canPay
      ? [{ label: "Return a bill", hint: "Refund a paid bill · Manager PIN", onClick: h.returns }]
      : []),
    {
      label: "Void order",
      hint: "Manager PIN",
      danger: true,
      disabled: !hasOrder,
      onClick: h.voidOrder,
    },
  ];
}
