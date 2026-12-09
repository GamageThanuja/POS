"use client";

import type {
  MenuItem,
  OpenItemInput,
  OpenOrderSummary,
  OrderType,
  OrderView,
  PosArea,
  PosMenu,
  ReceiptView,
  SplitPartView,
} from "@pos/contracts/pos";
import { newId } from "@pos/core/id";
import { discountPercent } from "@pos/core/order";
import { Button } from "@pos/ui/components/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Bike,
  ChefHat,
  CircleAlert,
  CircleCheck,
  LayoutGrid,
  ListOrdered,
  LogOut,
  Menu,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  StickyNote,
  Trash2,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApprovalCancelled, useApproval } from "@/components/approval";
import { useSession } from "@/components/session-provider";
import { StallSelect } from "@/components/stall-select";
import { UserStatus } from "@/components/user-status";
import { api, ApiClientError } from "@/lib/api-client";
import { hhmm, rs } from "@/lib/format";
import { AddonDialog } from "./addon-dialog";
import { DeliveryDialog } from "./delivery-dialog";
import { NoteDialog } from "./note-dialog";
import { ThemeToggle } from "@/components/theme-toggle";
import { FloorPlan, MoveItemsDialog, type FloorMode } from "./floor-plan";
import { useRealtime } from "@/lib/use-realtime";
import {
  comboPriceFor,
  contextFromOrder,
  discountLabel,
  missingDetails,
  previewTotals,
  KITCHEN_BADGE,
  KITCHEN_LABEL,
  TYPE_LABEL,
  unitPriceFor,
  type DraftLine,
  type OrderContext,
} from "./model";
import { OpenOrdersDialog } from "./open-orders-dialog";
import {
  ComboDialog,
  DiscountDialog,
  MoreDialog,
  OpenItemDialog,
  PriceDialog,
  PriceListDialog,
} from "./order-dialogs";
import { PaymentDialog } from "./payment-dialog";
import { ReceiptDialog } from "./receipt-dialog";
import { ReturnsDialog } from "./returns-dialog";
import { SplitDialog, type SplitRequest } from "./split-dialog";
import { VoidDialog } from "./void-dialog";

/** A toast: a short bold headline and, below it, one small detail line. */
type Notice = { kind: "error" | "ok"; text: string; detail?: string } | null;
type Modal =
  | { kind: "delivery"; then?: "send" }
  | { kind: "note"; lineId: string }
  | { kind: "addons"; item: MenuItem }
  | { kind: "orders" }
  | { kind: "pay"; order: OrderView; part?: SplitPartView }
  | { kind: "receipt"; receipt: ReceiptView; back?: boolean }
  | { kind: "split" }
  | { kind: "void-line"; lineId: string; name: string }
  | { kind: "void-order" }
  | { kind: "combo"; item: MenuItem }
  | { kind: "open-item" }
  | { kind: "discount"; lineId: string | null }
  | { kind: "price"; lineId: string }
  | { kind: "price-list" }
  | { kind: "more" }
  | { kind: "returns" }
  | { kind: "floor"; mode: FloorMode; lineIds?: string[] }
  | { kind: "move-items" }
  | null;

const NEW_ORDER: OrderContext = { type: "takeaway" };

const TYPE_ICON: Record<OrderType, typeof Bike> = {
  dine_in: UtensilsCrossed,
  takeaway: ShoppingBag,
  delivery: Bike,
};

const ownTableIds = (o: OrderView) => [
  ...(o.table ? [o.table.id] : []),
  ...o.linkedTables.map((t) => t.id),
];

const STALL_KEY = "pos.stall";

/**
 * W5 · Order screen, simplified (docs/plans/POS1.md): tap items, send to the
 * kitchen, pay. Waiters send; cashiers, managers and owners also take payment.
 */
export function PosScreen({ realtimeUrl }: { realtimeUrl: string | null }) {
  const { session, lock } = useSession();
  const qc = useQueryClient();
  const { withApproval, dialog: approvalDialog } = useApproval();
  useRealtime(realtimeUrl);
  const csrf = session.csrfToken;
  const canPay = !["waiter", "kitchen"].includes(session.user.role);

  const menuQ = useQuery({ queryKey: ["menu"], queryFn: () => api<PosMenu>("/api/pos/menu") });

  const ordersQ = useQuery({
    queryKey: ["orders"],
    queryFn: () => api<{ orders: OpenOrderSummary[] }>("/api/orders"),
    refetchInterval: 15_000,
  });

  const [orderId, setOrderId] = useState<string | null>(null);
  const orderQ = useQuery({
    queryKey: ["order", orderId],
    queryFn: () => api<OrderView>(`/api/orders/${orderId}`),
    enabled: orderId !== null,
    // Pay opens when the kitchen finishes (realtime, or this poll as the fallback).
    refetchInterval: (q) => (q.state.data?.kitchen.preparing ? 10_000 : false),
  });
  const order = orderId ? (orderQ.data ?? null) : null;

  const [ctx, setCtx] = useState<OrderContext>(NEW_ORDER);
  const [drafts, setDrafts] = useState<DraftLine[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedSent, setSelectedSent] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  // Owner 2026-12-10: stalls (food, ice cream, juice…) each have their own menu.
  // The device works one stall at a time, picked in the header and remembered.
  const [stall, setStall] = useState<string | null>(null);
  useEffect(() => setStall(localStorage.getItem(STALL_KEY)), []);
  const chooseStall = (id: string) => {
    localStorage.setItem(STALL_KEY, id);
    setStall(id);
    setCategory(null);
    setSearch("");
  };
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<Modal>(null);
  // The floor is only fetched (and kept live) while a screen shows it.
  const tablesQ = useQuery({
    queryKey: ["tables"],
    queryFn: () => api<{ areas: PosArea[] }>("/api/pos/tables"),
    enabled: modal?.kind === "floor",
    refetchInterval: 15_000,
  });
  const [notice, setNotice] = useState<Notice>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.kind === "ok" ? 3000 : 5000);
    return () => clearTimeout(t);
  }, [notice]);
  // Owner 2026-12-10: a dine-in order the kitchen finished shows a toast now and
  // again every minute until the kitchen marks it served.
  const readyKey = (ordersQ.data?.orders ?? [])
    .filter((o) => o.type === "dine_in" && o.kitchenReady.length > 0)
    .map((o) => o.id)
    .join(",");
  const [readyShown, setReadyShown] = useState(false);
  const seenReady = useRef<string[]>([]);
  useEffect(() => {
    const ids = readyKey ? readyKey.split(",") : [];
    const fresh = ids.some((id) => !seenReady.current.includes(id));
    seenReady.current = ids;
    if (ids.length === 0) {
      setReadyShown(false);
      return;
    }
    if (fresh) setReadyShown(true);
    const every = setInterval(() => setReadyShown(true), 60_000);
    return () => clearInterval(every);
  }, [readyKey]);
  useEffect(() => {
    if (!readyShown) return;
    const t = setTimeout(() => setReadyShown(false), 10_000);
    return () => clearTimeout(t);
  }, [readyShown]);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  // One server order per new-order attempt: a retried Send never opens two (rule 8).
  const createId = useRef(newId());

  const menu = menuQ.data;
  const type = order?.type ?? ctx.type;
  const totals = useMemo(
    () => (menu ? previewTotals(menu, ctx, order, drafts) : null),
    [menu, ctx, order, drafts],
  );

  if (menuQ.isError) {
    return (
      <Shell onLock={() => void lock("manual")}>
        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
          <p role="alert" className="text-destructive text-lg">
            The menu could not be loaded: {menuQ.error.message}
          </p>
          <Button size="touch" onClick={() => void menuQ.refetch()}>
            Try again
          </Button>
        </main>
      </Shell>
    );
  }
  if (!menu || !totals) {
    return (
      <Shell onLock={() => void lock("manual")}>
        <main className="flex flex-1 items-center justify-center text-lg">Loading the menu…</main>
      </Shell>
    );
  }

  const readyOrders = (ordersQ.data?.orders ?? []).filter(
    (o) => o.type === "dine_in" && o.kitchenReady.length > 0,
  );
  const fail = (e: unknown) => {
    if (e instanceof ApprovalCancelled) return;
    setNotice({ kind: "error", text: e instanceof Error ? e.message : "Something went wrong" });
  };
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["orders"] });
    void qc.invalidateQueries({ queryKey: ["tables"] });
  };
  /** Rule 15: someone else changed the order; reload it and say so. */
  const stale = async (message: string) => {
    setModal(null);
    setNotice({ kind: "error", text: message });
    if (orderId) await qc.invalidateQueries({ queryKey: ["order", orderId] });
    refresh();
  };

  const startNew = () => {
    setOrderId(null);
    setCtx(NEW_ORDER);
    setDrafts([]);
    setSelected(null);
    createId.current = newId();
  };

  const openOrder = (id: string) => {
    if (drafts.length > 0) {
      setNotice({ kind: "error", text: "Send or remove the new items first." });
      return;
    }
    setModal(null);
    setNotice((n) => (n?.kind === "error" ? null : n));
    setSelected(null);
    setOrderId(id);
  };

  // ── Lines ────────────────────────────────────────────────────────────────

  const addItem = (
    item: MenuItem,
    addonOptionIds: string[] = [],
    addonNames: string[] = [],
    comboItemIds: string[] = [],
  ) => {
    const unit = item.isCombo
      ? comboPriceFor(menu, item, type, comboItemIds)
      : unitPriceFor(menu, item, type, addonOptionIds);
    setFlash(item.id);
    setTimeout(() => setFlash((f) => (f === item.id ? null : f)), 250);
    setDrafts((ds) => {
      const same = ds.find(
        (d) =>
          d.itemId === item.id &&
          d.addonOptionIds.join() === addonOptionIds.join() &&
          d.comboItemIds.join() === comboItemIds.join() &&
          !d.note,
      );
      if (same) {
        setSelected(same.id);
        return ds.map((d) => (d === same ? { ...d, qty: d.qty + 1 } : d));
      }
      const line: DraftLine = {
        id: newId(),
        itemId: item.id,
        name: item.name,
        qty: 1,
        addonOptionIds,
        addonNames,
        comboItemIds,
        unitPriceMinor: unit,
        taxGroupId: item.taxGroupId,
        note: "",
      };
      setSelected(line.id);
      return [...ds, line];
    });
  };

  const addOpenItem = (open: OpenItemInput, qty: number, note: string) => {
    const line: DraftLine = {
      id: newId(),
      itemId: null,
      name: open.name,
      qty,
      addonOptionIds: [],
      addonNames: [],
      comboItemIds: [],
      open,
      unitPriceMinor: BigInt(open.priceMinor),
      taxGroupId: open.taxGroupId,
      note,
    };
    setDrafts((ds) => [...ds, line]);
    setSelected(line.id);
  };

  const tapItem = (item: MenuItem) => {
    setNotice((n) => (n?.kind === "error" ? null : n));
    if (item.soldOut || !item.available[type]) return;
    if (item.isCombo) setModal({ kind: "combo", item });
    else if (item.addonGroupIds.length > 0) setModal({ kind: "addons", item });
    else addItem(item);
  };

  const changeQty = (id: string, delta: number) =>
    setDrafts((ds) =>
      ds.flatMap((d) =>
        d.id !== id ? [d] : d.qty + delta <= 0 ? [] : [{ ...d, qty: d.qty + delta }],
      ),
    );

  /** Prices follow the order type (price lists): reprice drafts when it changes. */
  const applyContext = (next: OrderContext) => {
    setCtx(next);
    if (next.type !== ctx.type) {
      setDrafts((ds) =>
        ds.flatMap((d) => {
          if (d.open) return [d];
          const item = menu.items.find((i) => i.id === d.itemId);
          if (!item) return [];
          const unitPriceMinor = item.isCombo
            ? comboPriceFor(menu, item, next.type, d.comboItemIds)
            : unitPriceFor(menu, item, next.type, d.addonOptionIds);
          return [{ ...d, unitPriceMinor }];
        }),
      );
    }
  };

  // ── Send and pay ─────────────────────────────────────────────────────────

  const wireLines = () =>
    drafts.map((d) => ({
      id: d.id,
      ...(d.open ? { open: d.open } : { itemId: d.itemId! }),
      quantity: String(d.qty),
      addonOptionIds: d.addonOptionIds,
      comboItemIds: d.comboItemIds,
      ...(d.note.trim() ? { note: d.note.trim() } : {}),
    }));

  /** FR-ORD-23: open items above the role's limit need one manager approval per send. */
  const openItemApproval = () => {
    const open = drafts.filter((d) => d.open);
    const max = open.reduce(
      (m, d) => (BigInt(d.open!.priceMinor) > m ? BigInt(d.open!.priceMinor) : m),
      0n,
    );
    return {
      title: `Open item: ${open.map((d) => `${d.name} Rs. ${rs(d.open!.priceMinor)}`).join(", ")}`,
      reasons: ["Not on the menu", "Other"],
      subjectType: "order_line",
      subjectId: open[0]?.id ?? null,
      context: { amountMinor: max.toString() },
      payload: open.map((d) => ({ id: d.id, name: d.open!.name, priceMinor: d.open!.priceMinor })),
    };
  };

  /** Sends the drafts (a new order or another round). Returns the saved order. */
  const send = async (context = ctx): Promise<OrderView | null> => {
    if (drafts.length === 0) return order;
    if (!order) {
      const missing = missingDetails(context);
      if (missing) return null;
    }
    setBusy(true);
    try {
      const run = (token?: string) => {
        const headers: Record<string, string> = token ? { "x-approval-token": token } : {};
        return order
          ? api<OrderView>(`/api/orders/${order.id}/lines`, {
              csrf,
              headers,
              body: { version: order.version, lines: wireLines() },
            })
          : api<OrderView>("/api/orders", {
              csrf,
              headers,
              body: {
                clientId: createId.current,
                type: context.type,
                ...(context.tableId ? { tableId: context.tableId } : {}),
                ...(context.guests ? { guests: context.guests } : {}),
                ...(context.customerName ? { customerName: context.customerName.trim() } : {}),
                ...(context.customerPhone ? { customerPhone: context.customerPhone.trim() } : {}),
                ...(context.deliveryAddress
                  ? { deliveryAddress: context.deliveryAddress.trim() }
                  : {}),
                ...(context.deliveryZone ? { deliveryZone: context.deliveryZone } : {}),
                lines: wireLines(),
              },
            });
      };
      const saved = drafts.some((d) => d.open)
        ? await withApproval(openItemApproval(), run)
        : await run();
      qc.setQueryData(["order", saved.id], saved);
      setOrderId(saved.id);
      setCtx(contextFromOrder(saved));
      setDrafts([]);
      setSelected(null);
      createId.current = newId();
      setNotice({ kind: "ok", text: "Sent to kitchen", detail: `Order ${saved.number}` });
      refresh();
      return saved;
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) await stale(e.message);
      else fail(e);
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** What a new order still needs: a table (floor plan) or the delivery details. */
  const askDetails = (then: "send") => {
    if (ctx.type === "dine_in") {
      setNotice({ kind: "error", text: "Choose a table for this order." });
      setModal({ kind: "floor", mode: { kind: "open" } });
    } else setModal({ kind: "delivery", then });
  };

  /** Owner request 2026-12-08: after Send the cart clears for the next order. */
  const onSend = async () => {
    if (!order && missingDetails(ctx)) return askDetails("send");
    if (await send()) startNew();
  };

  /** Owner 2026-12-09: Pay is for an opened, fully sent order; new items go to the kitchen first. */
  // Owner 2026-12-10: and only once the kitchen has finished it (the server checks too).
  const preparing = order?.kitchen.preparing ?? false;
  const canPayNow = order !== null && drafts.length === 0 && totals.totalMinor > 0n && !preparing;
  const onPay = () => {
    if (!order || !canPayNow) return;
    const part = order.splits.find((p) => p.status === "open");
    setModal({ kind: "pay", order, ...(part ? { part } : {}) });
  };

  const voidLine = async (lineId: string, reason: string, made: boolean) => {
    if (!order) return;
    setModal(null);
    const line = order.lines.find((l) => l.id === lineId);
    try {
      const saved = await withApproval(
        {
          title: `Void ${line?.quantity ?? ""} × ${line?.name ?? ""} · Rs. ${rs(line?.grossMinor ?? "0")}`,
          detail: `Order ${order.number}`,
          reasons: [reason],
          subjectType: "order_line",
          subjectId: lineId,
          payload: { orderId: order.id, lineId, reason, made },
        },
        (token) =>
          api<OrderView>(`/api/orders/${order.id}/void-line`, {
            csrf,
            body: { version: order.version, lineId, reason, made },
            headers: token ? { "x-approval-token": token } : {},
          }),
      );
      qc.setQueryData(["order", saved.id], saved);
      setSelectedSent(null);
      if (saved.status === "voided") {
        // That was the last item: the server closed the empty order and freed its table.
        startNew();
        setNotice({ kind: "ok", text: "Order voided", detail: `Order ${order.number}` });
      } else setNotice({ kind: "ok", text: "Item voided", detail: line?.name });
      refresh();
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) await stale(e.message);
      else fail(e);
    }
  };

  const voidOrder = async (reason: string, made: boolean) => {
    if (!order) return;
    setModal(null);
    try {
      await withApproval(
        {
          title: `Void order ${order.number} · Rs. ${rs(order.totals.totalMinor)}`,
          detail: order.table ? `Table ${order.table.name}` : (order.customerName ?? undefined),
          reasons: [reason],
          subjectType: "order",
          subjectId: order.id,
          payload: { orderId: order.id, reason, made },
        },
        (token) =>
          api(`/api/orders/${order.id}/void`, {
            csrf,
            body: { version: order.version, reason, made },
            headers: token ? { "x-approval-token": token } : {},
          }),
      );
      startNew();
      setNotice({ kind: "ok", text: "Order voided", detail: `Order ${order.number}` });
      refresh();
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) await stale(e.message);
      else fail(e);
    }
  };

  /** One change to the running order, through W6 when the role needs a manager. */
  const adjust = async (
    path: string,
    body: Record<string, unknown>,
    toast: string,
    spec?: Parameters<typeof withApproval>[0],
  ) => {
    if (!order) return;
    setModal(null);
    try {
      const run = (token?: string) =>
        api<OrderView>(`/api/orders/${order.id}/${path}`, {
          csrf,
          body: { version: order.version, ...body },
          headers: token ? { "x-approval-token": token } : {},
        });
      const saved = spec ? await withApproval(spec, run) : await run();
      qc.setQueryData(["order", saved.id], saved);
      setSelectedSent(null);
      // Transfer onto a busy table continues on that table's order; a released or
      // emptied order is gone (FR-TBL-07, -08, -10).
      if (saved.status === "merged" || saved.status === "voided") startNew();
      else if (saved.id !== order.id) setOrderId(saved.id);
      setNotice({ kind: "ok", text: toast });
      refresh();
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) await stale(e.message);
      else fail(e);
    }
  };

  /** The amount a discount applies to, as the server computes it (FR-PRM-03). */
  const discountBase = (lineId: string | null): bigint => {
    if (!order) return 0n;
    if (lineId) return BigInt(order.lines.find((l) => l.id === lineId)?.grossMinor ?? "0");
    return BigInt(order.totals.subtotalMinor) - BigInt(order.totals.lineDiscountMinor);
  };

  const applyDiscount = (
    lineId: string | null,
    d: { kind: "percent" | "amount"; value: string },
    reason: string,
  ) => {
    if (!order) return;
    const base = discountBase(lineId);
    const core =
      d.kind === "percent"
        ? { kind: "percent" as const, percent: d.value }
        : { kind: "amount" as const, amountMinor: BigInt(d.value) };
    const line = lineId ? order.lines.find((l) => l.id === lineId) : null;
    void adjust(
      "discount",
      { lineId, discount: d, reason },
      `Discount ${discountLabel(d, rs)} applied`,
      {
        title: `Discount ${discountLabel(d, rs)} on ${line ? line.name : `order ${order.number}`}`,
        detail: `Applies to Rs. ${rs(base)}`,
        reasons: [reason],
        subjectType: lineId ? "order_line" : "order",
        subjectId: lineId ?? order.id,
        context: { percent: discountPercent(core, base) },
        payload: { orderId: order.id, lineId, discount: d, reason },
      },
    );
  };

  const changePrice = (lineId: string, unitPriceMinor: bigint, reason: string) => {
    if (!order) return;
    const line = order.lines.find((l) => l.id === lineId);
    void adjust(
      "line-price",
      { lineId, unitPriceMinor: unitPriceMinor.toString(), reason },
      `${line?.name ?? "Line"} now Rs. ${rs(unitPriceMinor)}`,
      {
        title: `Price of ${line?.name ?? ""}: Rs. ${rs(line?.unitPriceMinor ?? "0")} → Rs. ${rs(unitPriceMinor)}`,
        reasons: [reason],
        subjectType: "order_line",
        subjectId: lineId,
        context: { amountMinor: unitPriceMinor.toString() },
        payload: { orderId: order.id, lineId, unitPriceMinor: unitPriceMinor.toString(), reason },
      },
    );
  };

  const printPreBill = async () => {
    if (!order) return;
    setModal(null);
    try {
      const run = (token?: string) =>
        api<ReceiptView>(`/api/orders/${order.id}/prebill`, {
          csrf,
          body: { version: order.version },
          headers: token ? { "x-approval-token": token } : {},
        });
      const receipt = await withApproval(
        {
          title: `Reprint the guest bill · Order ${order.number}`,
          reasons: ["Guest asked again", "Order changed", "Other"],
          subjectType: "order",
          subjectId: order.id,
          payload: { orderId: order.id, version: order.version },
        },
        run,
      );
      await qc.invalidateQueries({ queryKey: ["order", order.id] });
      refresh();
      setModal({ kind: "receipt", receipt, back: true });
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) await stale(e.message);
      else fail(e);
    }
  };

  const split = (r: SplitRequest) => void adjust("split", r, `Split into ${r.parts} parts`);

  const printPart = async (billId: string) => {
    try {
      const receipt = await api<ReceiptView>(`/api/bills/${billId}`);
      setModal({ kind: "receipt", receipt, back: true });
    } catch (e) {
      fail(e);
    }
  };

  const moreActions = () => {
    const split = (order?.splits.length ?? 0) > 0;
    const hasOrder = order !== null;
    return [
      {
        label: "Bill discount",
        hint: hasOrder
          ? order.billDiscount
            ? "Change or remove"
            : "% or amount"
          : "Send the order first",
        disabled: !hasOrder,
        onClick: () => setModal({ kind: "discount", lineId: null }),
      },
      {
        label: "Open item",
        hint: "Not on the menu",
        onClick: () => setModal({ kind: "open-item" }),
      },
      {
        label: "Price list",
        hint: order?.priceList?.name ?? "Automatic",
        disabled: !hasOrder,
        onClick: () => setModal({ kind: "price-list" }),
      },
      {
        label: "Guest bill",
        hint: order?.preBillPrinted ? "Printed · reprint" : "Pre-bill, not a receipt",
        disabled: !hasOrder || split,
        onClick: () => void printPreBill(),
      },
      split
        ? {
            label: "Undo split",
            hint: "While no part is paid",
            disabled: order?.splits.some((p) => p.status === "paid") ?? true,
            onClick: () => void adjust("unsplit", {}, "Split undone"),
          }
        : {
            label: "Split bill",
            hint: "By items or equally",
            disabled: !hasOrder || drafts.length > 0,
            onClick: () => setModal({ kind: "split" }),
          },
      ...(order?.type === "dine_in" || (!order && ctx.type === "dine_in")
        ? [
            {
              label: "Transfer table",
              hint: order?.table ? `From ${order.table.name}` : "Send the order first",
              disabled: !hasOrder || split,
              onClick: () =>
                order &&
                setModal({
                  kind: "floor",
                  mode: {
                    kind: "transfer",
                    orderId: order.id,
                    tableIds: ownTableIds(order),
                    label: `Table ${order.table?.name ?? ""}`,
                  },
                }),
            },
            {
              label: "Move items",
              hint: "To another table",
              disabled: !hasOrder || split || drafts.length > 0,
              onClick: () => setModal({ kind: "move-items" }),
            },
            {
              label: "Merge tables",
              hint:
                (order?.linkedTables.length ?? 0) > 0
                  ? `With ${order!.linkedTables.map((t) => t.name).join(", ")}`
                  : "One order for a big group",
              disabled: !hasOrder || split,
              onClick: () =>
                order &&
                setModal({
                  kind: "floor",
                  mode: {
                    kind: "merge",
                    orderId: order.id,
                    tableIds: ownTableIds(order),
                    label: `Table ${order.table?.name ?? ""}`,
                  },
                }),
            },
            {
              label: "Release table",
              hint: "Opened by mistake",
              disabled: !hasOrder || order.lines.some((l) => l.status !== "voided"),
              onClick: () => void adjust("release", {}, "Table released"),
            },
          ]
        : []),
      // RET1: returns of paid bills, for the roles that take payment; always a manager PIN.
      ...(canPay
        ? [
            {
              label: "Return a bill",
              hint: "Refund a paid bill · Manager PIN",
              onClick: () => setModal({ kind: "returns" }),
            },
          ]
        : []),
      {
        label: "Void order",
        hint: "Manager PIN",
        danger: true,
        disabled: !hasOrder,
        onClick: () => setModal({ kind: "void-order" }),
      },
    ];
  };

  // ── Layout ───────────────────────────────────────────────────────────────

  const q = search.trim().toLowerCase();
  const stalls = menu.stations.filter((st) => menu.categories.some((c) => c.stationId === st.id));
  // One stall at a time; a single-stall outlet just shows its whole menu.
  const currentStall =
    stalls.length > 1 ? (stalls.find((st) => st.id === stall) ?? stalls[0]!).id : null;
  const shownCategories = currentStall
    ? menu.categories.filter((c) => c.stationId === currentStall)
    : menu.categories;
  const currentCategory =
    category && shownCategories.some((c) => c.id === category) ? category : shownCategories[0]?.id;
  const visible = menu.items.filter((i) =>
    q
      ? shownCategories.some((c) => c.id === i.categoryId) &&
        (i.name.toLowerCase().includes(q) || i.code.toLowerCase() === q)
      : currentCategory === i.categoryId,
  );
  // Voided items leave the cart (owner 2026-12-09); they stay on the server for audit and the Z.
  const sentLines = (order?.lines ?? []).filter((l) => l.status !== "voided");
  const rounds = [...new Set(sentLines.map((l) => l.roundNumber ?? 0))];
  const nextRound = Math.max(0, ...(order?.lines ?? []).map((l) => l.roundNumber ?? 0)) + 1;
  const orderTitle = order
    ? order.table
      ? `Table ${[order.table, ...order.linkedTables].map((t) => t.name).join(" + ")}`
      : `${TYPE_LABEL[order.type]} · ${order.customerName ?? `Order ${order.number}`}`
    : ctx.type === "dine_in"
      ? ctx.tableName
        ? `Table ${ctx.tableName}`
        : "Dine-in · choose a table"
      : `${TYPE_LABEL[ctx.type]}${ctx.customerName ? ` · ${ctx.customerName}` : ""}`;
  /** The cart's type switch: dine-in picks a table, delivery asks who and where. */
  const chooseType = (t: OrderType) => {
    setNotice((n) => (n?.kind === "error" ? null : n));
    if (t === "dine_in") setModal({ kind: "floor", mode: { kind: "open" } });
    else if (t === "delivery") setModal({ kind: "delivery" });
    else applyContext({ type: "takeaway" });
  };
  const openCount = ordersQ.data?.orders.length ?? 0;

  return (
    <Shell
      onLock={() => void lock("manual")}
      right={
        stalls.length > 1 && (
          <StallSelect stalls={stalls} value={currentStall} onChange={chooseStall} />
        )
      }
      left={
        <>
          <Button size="touch" variant="secondary" onClick={startNew} disabled={busy}>
            <Plus aria-hidden="true" /> New order
          </Button>
          <Button
            size="touch"
            variant="secondary"
            onClick={() => setModal({ kind: "floor", mode: { kind: "open" } })}
          >
            <LayoutGrid aria-hidden="true" /> Floor plan
          </Button>
          <Button size="touch" variant="secondary" onClick={() => setModal({ kind: "orders" })}>
            <ListOrdered aria-hidden="true" /> Open orders ({openCount})
          </Button>
        </>
      }
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(20rem,26rem)_11rem_1fr]">
        {/* Order (left) */}
        <section aria-label="Order" className="flex min-h-0 flex-col border-r">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
            <div>
              <h1 className="text-xl font-bold" data-testid="order-title">
                {orderTitle}
              </h1>
              <p className="text-muted-foreground text-sm">
                {order
                  ? `Order ${order.number} · ${TYPE_LABEL[order.type]}${order.guests ? ` · ${order.guests} guests` : ""} · since ${hhmm(order.openedAt)}`
                  : `New order · ${TYPE_LABEL[ctx.type]}`}
              </p>
              {order && order.kitchen.stations.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-1" data-testid="kitchen-status">
                  {order.kitchen.stations.map((k, i) => {
                    const status = k.status === "completed" ? "served" : k.status;
                    const by =
                      k.status === "cooking" && k.acceptedAt && k.estimateMin
                        ? ` · ready by ${hhmm(new Date(Date.parse(k.acceptedAt) + k.estimateMin * 60_000).toISOString())}`
                        : "";
                    return (
                      <span
                        key={i}
                        className={`rounded px-1.5 py-0.5 text-xs font-semibold ${KITCHEN_BADGE[status]}`}
                      >
                        {k.station}: {KITCHEN_LABEL[status]}
                        {by}
                      </span>
                    );
                  })}
                </p>
              )}
            </div>
            {order?.type === "delivery" && (
              <p className="text-muted-foreground w-full text-sm">
                {order.customerName}
                {order.customerPhone ? ` · ${order.customerPhone}` : ""}
                {order.deliveryAddress ? ` · ${order.deliveryAddress}` : ""}
              </p>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {sentLines.length === 0 && drafts.length === 0 && (
              <p className="text-muted-foreground mt-8 text-center">
                Tap items on the right to add them.
              </p>
            )}
            {rounds.map((r) => (
              <div key={r} className="mb-3">
                <p className="text-muted-foreground text-xs font-bold tracking-wide uppercase">
                  Round {r} · sent
                </p>
                {sentLines
                  .filter((l) => (l.roundNumber ?? 0) === r && !l.parentLineId)
                  .map((l) => {
                    const voided = l.status === "voided";
                    const parts = sentLines.filter((c) => c.parentLineId === l.id);
                    const on = selectedSent === l.id && !voided;
                    return (
                      <div
                        key={l.id}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest("button")) return;
                          setSelectedSent(on ? null : l.id);
                        }}
                        className={`my-1.5 cursor-pointer rounded-lg border-2 px-2.5 py-1.5 shadow-sm ${on ? "border-brand bg-brand-soft" : "bg-card border-border hover:border-brand/50"}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            disabled={voided}
                            aria-expanded={on}
                            onClick={() => setSelectedSent(on ? null : l.id)}
                            className={`flex-1 text-left ${voided ? "text-muted-foreground line-through" : ""}`}
                          >
                            <span className="block text-base">
                              {l.quantity} × {l.name}
                              {l.isOpenItem && (
                                <span className="text-muted-foreground text-xs"> · open item</span>
                              )}
                              {l.priceOverridden && (
                                <span className="text-muted-foreground text-xs">
                                  {" "}
                                  · price changed
                                </span>
                              )}
                            </span>
                            {l.addons.length > 0 && (
                              <span className="text-muted-foreground block text-sm">
                                + {l.addons.map((a) => a.name).join(" · + ")}
                              </span>
                            )}
                            {parts.map((c) => (
                              <span key={c.id} className="text-muted-foreground block text-sm">
                                · {c.name}
                              </span>
                            ))}
                            {l.note && (
                              <span className="block text-sm text-amber-800 dark:text-amber-300">
                                {l.note}
                              </span>
                            )}
                            {l.kitchenRejected && !voided && (
                              <span className="text-destructive block text-sm font-semibold">
                                Kitchen: {l.kitchenRejected} · void it
                              </span>
                            )}
                            {l.discount && !voided && (
                              <span className="text-brand block text-sm font-semibold">
                                Discount {discountLabel(l.discount, rs)} · {l.discount.reason}
                              </span>
                            )}
                            {voided && <span className="block text-xs no-underline">VOID</span>}
                          </button>
                          <LinePrice
                            grossMinor={BigInt(l.grossMinor)}
                            discountMinor={voided ? 0n : BigInt(l.lineDiscountMinor)}
                            voided={voided}
                          />
                        </div>
                        {/* Actions sit in the bottom-right corner (owner 2026-12-09). */}
                        {(on || !voided) && (
                          <div className="mt-1 flex items-end gap-2">
                            {on && (
                              <div className="grid flex-1 grid-cols-2 gap-2">
                                <Button
                                  variant="outline"
                                  className="h-10 border-2"
                                  onClick={() => setModal({ kind: "discount", lineId: l.id })}
                                >
                                  {l.discount ? "Change discount" : "Discount"}
                                </Button>
                                <Button
                                  variant="outline"
                                  className="h-10 border-2"
                                  onClick={() => setModal({ kind: "price", lineId: l.id })}
                                >
                                  Price
                                </Button>
                              </div>
                            )}
                            {!voided && (
                              <button
                                type="button"
                                aria-label={`Void ${l.name}`}
                                title="Void"
                                className="text-destructive hover:border-destructive ml-auto inline-flex size-10 items-center justify-center rounded-md border-2"
                                onClick={() =>
                                  setModal({ kind: "void-line", lineId: l.id, name: l.name })
                                }
                              >
                                <Trash2 className="size-5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            ))}

            {drafts.length > 0 && (
              <div>
                <p className="text-xs font-bold tracking-wide text-amber-700 uppercase dark:text-amber-400">
                  {order ? `Round ${nextRound} · ` : ""}Not sent
                </p>
                {drafts.map((d) => {
                  const on = selected === d.id;
                  return (
                    <div
                      key={d.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("button")) return;
                        setSelected(on ? null : d.id);
                      }}
                      className={`my-1.5 cursor-pointer rounded-lg border-2 px-2.5 py-1.5 shadow-sm ${on ? "border-brand bg-brand-soft" : "bg-card border-border hover:border-brand/50"}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          onClick={() => setSelected(on ? null : d.id)}
                          aria-expanded={on}
                        >
                          <span className="block text-base font-semibold">
                            {d.qty} × {d.name}
                          </span>
                          {d.addonNames.length > 0 && (
                            <span className="text-muted-foreground block text-sm">
                              + {d.addonNames.join(" · + ")}
                            </span>
                          )}
                          {d.note && (
                            <span className="block text-sm text-amber-800 dark:text-amber-300">
                              {d.note}
                            </span>
                          )}
                        </button>
                        <LinePrice
                          grossMinor={d.unitPriceMinor * BigInt(d.qty)}
                          discountMinor={0n}
                        />
                      </div>
                      {/* Quantity on the left when selected; note and bin in the bottom-right corner. */}
                      <div className="mt-1 flex items-center gap-2">
                        {on && (
                          <>
                            <Button
                              size="touch"
                              variant="outline"
                              className="border-2"
                              aria-label="One less"
                              onClick={() => changeQty(d.id, -1)}
                            >
                              <Minus />
                            </Button>
                            <span
                              className="w-10 text-center text-2xl font-bold"
                              aria-live="polite"
                            >
                              {d.qty}
                            </span>
                            <Button
                              size="touch"
                              variant="outline"
                              className="border-2"
                              aria-label="One more"
                              onClick={() => changeQty(d.id, 1)}
                            >
                              <Plus />
                            </Button>
                          </>
                        )}
                        <div className="ml-auto flex gap-1">
                          <button
                            type="button"
                            aria-label={`Note for ${d.name}`}
                            title="Note for the kitchen"
                            onClick={() => setModal({ kind: "note", lineId: d.id })}
                            className={`inline-flex size-10 items-center justify-center rounded-md border-2 ${
                              d.note
                                ? "border-brand bg-brand text-primary-foreground"
                                : "hover:border-brand"
                            }`}
                          >
                            <StickyNote className="size-5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${d.name}`}
                            title="Remove"
                            onClick={() => setDrafts((ds) => ds.filter((x) => x.id !== d.id))}
                            className="text-destructive hover:border-destructive inline-flex size-10 items-center justify-center rounded-md border-2"
                          >
                            <Trash2 className="size-5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {order && order.splits.length > 0 && (
            <section className="border-t p-3" aria-label="Split bill">
              <p className="text-muted-foreground mb-2 text-xs font-bold tracking-wide uppercase">
                Split bill · {order.splits.filter((p) => p.status === "paid").length} of{" "}
                {order.splits.length} paid
              </p>
              <div className="grid gap-2">
                {order.splits.map((p) => (
                  <div
                    key={p.billId}
                    className={`flex items-center justify-between gap-2 rounded-lg border-2 p-2 ${p.status === "paid" ? "opacity-60" : ""}`}
                  >
                    <div>
                      <p className="font-bold">
                        Part {p.part} · Rs. {rs(p.totalMinor)}
                      </p>
                      <p className="text-muted-foreground text-sm">
                        {p.status === "paid"
                          ? `Paid · ${p.number}`
                          : p.lines.map((l) => `${l.quantity} × ${l.name}`).join(", ")}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="touch"
                        variant="outline"
                        className="border-2"
                        onClick={() => void printPart(p.billId)}
                      >
                        Print
                      </Button>
                      {p.status === "open" && canPay && (
                        <Button
                          size="touch"
                          onClick={() => setModal({ kind: "pay", order, part: p })}
                        >
                          Pay part {p.part}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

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
                label={`Service charge ${menu.totals.serviceCharge?.ratePercent ?? ""}%`}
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
            {totals.roundingMinor !== 0n && (
              <TotalRow label="Rounding" value={totals.roundingMinor} />
            )}
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold">Total</span>
              <span className="text-3xl font-bold" data-testid="total">
                Rs. {rs(totals.totalMinor)}
              </span>
            </div>
          </div>

          {/* Owner request 2026-12-09: order type and More as four tiles in
              their own band under the totals. A sent order keeps its type, so
              the switch then only shows it. */}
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
                      disabled={order !== null && !on}
                      onClick={() => !order && chooseType(t)}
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
                onClick={() => setModal({ kind: "more" })}
                className="bg-card hover:border-brand flex h-14 items-center justify-center gap-2 rounded-xl border-2 px-2 text-base font-bold shadow-sm transition active:scale-95"
              >
                <Menu className="size-6" aria-hidden="true" />
                More
              </button>
            </div>
          </div>
        </section>

        {/* Categories (middle) */}
        <nav
          aria-label="Menu categories"
          className="bg-muted/40 flex gap-2 overflow-x-auto border-r p-3 lg:flex-col lg:overflow-y-auto"
        >
          {shownCategories.map((c) => {
            const on = !q && currentCategory === c.id;
            return (
              <button
                key={c.id}
                type="button"
                aria-current={on}
                onClick={() => {
                  setCategory(c.id);
                  setSearch("");
                }}
                className={`min-h-14 shrink-0 rounded-lg border-2 px-3 text-left text-base font-bold ${
                  on ? "bg-ink text-ink-foreground" : "bg-background"
                }`}
              >
                {c.name}
              </button>
            );
          })}
        </nav>

        {/* Items and actions (right) */}
        <section aria-label="Menu" className="flex min-h-0 flex-col">
          <div className="flex gap-2 p-3">
            <label className="bg-background flex h-12 flex-1 items-center gap-2 rounded-lg border-2 px-3">
              <Search className="text-muted-foreground size-5" aria-hidden="true" />
              <input
                className="h-full flex-1 bg-transparent text-base outline-none"
                placeholder='Search: type "kot" for Kottu…'
                aria-label="Search the menu"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <Button
              size="touch"
              variant="outline"
              className="h-12 border-2"
              onClick={() => setModal({ kind: "open-item" })}
            >
              <Plus aria-hidden="true" /> Open item
            </Button>
          </div>
          <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-3 overflow-y-auto p-3 pt-0 sm:grid-cols-3 xl:grid-cols-4">
            {visible.map((i) => {
              const off = i.soldOut || !i.available[type];
              return (
                <button
                  key={i.id}
                  type="button"
                  disabled={off}
                  onClick={() => tapItem(i)}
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
            {visible.length === 0 && (
              <p className="text-muted-foreground col-span-full">Nothing found.</p>
            )}
          </div>

          {/* Same height as the cart's 2 x 2 tile band so both bottom bands line up (owner 2026-12-09). */}
          <div className="border-t p-3">
            <div className={`grid gap-3 ${canPay ? "grid-cols-[2fr_1fr]" : "grid-cols-1"}`}>
              <Button
                size="touch"
                className="h-[7.75rem] text-2xl"
                disabled={busy || drafts.length === 0}
                onClick={() => void onSend()}
              >
                <ChefHat className="size-7" aria-hidden="true" />
                {busy
                  ? "Sending…"
                  : `Send to kitchen${drafts.length ? ` (${drafts.reduce((a, d) => a + d.qty, 0)})` : ""}`}
              </Button>
              {canPay && (
                <Button
                  size="touch"
                  className="bg-busy text-busy-foreground hover:bg-busy/85 h-[7.75rem] text-2xl"
                  disabled={busy || !canPayNow}
                  title={
                    canPayNow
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
                    {preparing && drafts.length === 0 && (
                      <span data-testid="pay-waiting" className="text-sm font-semibold">
                        Kitchen still preparing
                      </span>
                    )}
                  </span>
                </Button>
              )}
            </div>
          </div>
        </section>
      </div>

      {readyShown && readyOrders.length > 0 && (
        <div className="fixed top-20 left-1/2 z-50 w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2">
          <button
            type="button"
            data-testid="ready-toast"
            onClick={() => {
              setReadyShown(false);
              if (readyOrders.length === 1) openOrder(readyOrders[0]!.id);
              else setModal({ kind: "floor", mode: { kind: "open" } });
            }}
            className="toast-in flex min-h-20 w-full items-center gap-3 rounded-xl bg-emerald-600 px-4 py-4 text-left text-white shadow-lg ring-4 ring-emerald-300"
          >
            <BellRing className="size-7 shrink-0 animate-bounce" aria-hidden="true" />
            <span className="min-w-0 flex-1" role="alert">
              <span className="block text-lg leading-snug font-bold">
                {readyOrders.length === 1
                  ? `${readyOrders[0]!.label} is ready`
                  : `${readyOrders.length} tables are ready`}
              </span>
              <span className="block truncate text-sm opacity-90">
                {readyOrders.length === 1
                  ? `Order ${readyOrders[0]!.number} · ${readyOrders[0]!.kitchenReady.join(" & ")} · serve it now`
                  : readyOrders.map((o) => o.label.replace(/^Table /, "T")).join(", ")}
              </span>
            </span>
          </button>
        </div>
      )}

      {/* Toasts (owner 2026-12-09): top right, over the screen, never moving the layout.
          No close button: they fade on their own (ok 3 s, errors 5 s) and taps go through them. */}
      <div
        role={notice?.kind === "error" ? "alert" : "status"}
        className="pointer-events-none fixed top-20 right-4 z-50 flex w-[min(20rem,calc(100vw-2rem))] justify-end"
      >
        {notice && (
          <p
            key={`${notice.text}|${notice.detail ?? ""}`}
            data-testid="toast"
            className={`toast-in flex min-h-20 w-auto max-w-full min-w-56 items-center gap-3 rounded-xl px-4 py-4 shadow-lg ${
              notice.kind === "error" ? "bg-destructive text-white" : "bg-ink text-ink-foreground"
            }`}
          >
            {notice.kind === "error" ? (
              <CircleAlert className="size-6 shrink-0" aria-hidden="true" />
            ) : (
              <CircleCheck className="size-6 shrink-0" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-base leading-snug font-bold">{notice.text}</span>
              {notice.detail && (
                <span className="block truncate text-sm opacity-85">{notice.detail}</span>
              )}
            </span>
          </p>
        )}
      </div>

      {modal?.kind === "addons" && (
        <AddonDialog
          item={modal.item}
          groups={modal.item.addonGroupIds.flatMap((id) =>
            menu.addonGroups.filter((g) => g.id === id),
          )}
          basePriceMinor={BigInt(modal.item.prices[type])}
          onAdd={(ids, names) => {
            addItem(modal.item, ids, names);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "delivery" && (
        <DeliveryDialog
          initial={ctx}
          menu={menu}
          onSave={(next) => {
            const then = modal.then;
            setModal(null);
            if (order) return;
            applyContext(next);
            if (then === "send") void send(next).then((saved) => saved && startNew());
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "note" && (
        <NoteDialog
          itemName={drafts.find((d) => d.id === modal.lineId)?.name ?? ""}
          note={drafts.find((d) => d.id === modal.lineId)?.note ?? ""}
          onSave={(note) => {
            setDrafts((ds) => ds.map((x) => (x.id === modal.lineId ? { ...x, note } : x)));
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "floor" && (
        <FloorPlan
          areas={tablesQ.data?.areas ?? []}
          mode={modal.mode}
          userId={session.user.id}
          onOpenOrder={openOrder}
          onNewOrder={(t, guests) => {
            if (drafts.length > 0 && order) {
              setNotice({ kind: "error", text: "Send or remove the new items first." });
              return;
            }
            setModal(null);
            setNotice((n) => (n?.kind === "error" ? null : n));
            setOrderId(null);
            applyContext({
              type: "dine_in",
              tableId: t.id,
              tableName: t.name,
              ...(guests ? { guests } : {}),
            });
            createId.current = newId();
          }}
          onPick={(t) => {
            const m = modal.mode;
            if (m.kind === "transfer")
              void adjust("transfer", { tableId: t.id }, `Moved to table ${t.name}`);
            else if (m.kind === "move")
              void adjust(
                "move-lines",
                { tableId: t.id, lineIds: modal.lineIds ?? [] },
                `Moved ${m.count} item${m.count === 1 ? "" : "s"} to table ${t.name}`,
              );
          }}
          onMerge={(tables) =>
            void adjust(
              "merge-tables",
              { tableIds: tables.map((t) => t.id) },
              `Joined ${tables.map((t) => t.name).join(", ")}`,
            )
          }
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "move-items" && order && (
        <MoveItemsDialog
          lines={order.lines}
          onNext={(lineIds) =>
            setModal({
              kind: "floor",
              lineIds,
              mode: {
                kind: "move",
                orderId: order.id,
                tableIds: ownTableIds(order),
                label: `Table ${order.table?.name ?? ""}`,
                count: lineIds.length,
              },
            })
          }
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "orders" && (
        <OpenOrdersDialog
          orders={ordersQ.data?.orders ?? []}
          onPick={openOrder}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "pay" && (
        <PaymentDialog
          order={modal.order}
          {...(modal.part ? { part: modal.part } : {})}
          menu={menu}
          onClose={() => setModal(null)}
          onStale={(m) => void stale(m)}
          onPaid={(receipt) => {
            const partsLeft = modal.part
              ? modal.order.splits.filter(
                  (p) => p.status === "open" && p.billId !== modal.part!.billId,
                ).length
              : 0;
            setNotice(null);
            refresh();
            if (partsLeft > 0) {
              // More parts to pay: stay on the order.
              void qc.invalidateQueries({ queryKey: ["order", modal.order.id] });
              setModal({ kind: "receipt", receipt, back: true });
            } else {
              setModal({ kind: "receipt", receipt });
              startNew();
            }
          }}
        />
      )}
      {modal?.kind === "receipt" && (
        <ReceiptDialog
          receipt={modal.receipt}
          closeLabel={modal.back ? "Back to order" : "New order"}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "void-line" && (
        <VoidDialog
          title={`Void ${modal.name}`}
          reasons={menu.voidReasons}
          onConfirm={(reason, made) => void voidLine(modal.lineId, reason, made)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "void-order" && order && (
        <VoidDialog
          title={`Void order ${order.number}`}
          reasons={menu.voidReasons}
          onConfirm={(reason, made) => void voidOrder(reason, made)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "combo" && (
        <ComboDialog
          item={modal.item}
          groups={menu.combos[modal.item.id] ?? []}
          basePriceMinor={BigInt(modal.item.prices[type])}
          onAdd={(ids, names) => {
            addItem(modal.item, [], names, ids);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "open-item" && (
        <OpenItemDialog
          menu={menu}
          onAdd={(open, qty, note) => {
            addOpenItem(open, qty, note);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "discount" && order && (
        <DiscountDialog
          title={
            modal.lineId
              ? `Discount · ${order.lines.find((l) => l.id === modal.lineId)?.name ?? ""}`
              : `Bill discount · Order ${order.number}`
          }
          baseMinor={discountBase(modal.lineId)}
          reasons={menu.discountReasons}
          current={
            modal.lineId
              ? (order.lines.find((l) => l.id === modal.lineId)?.discount ?? null)
              : order.billDiscount
          }
          onApply={(d, reason) => applyDiscount(modal.lineId, d, reason)}
          onRemove={() =>
            void adjust(
              "discount",
              { lineId: modal.lineId, discount: null, reason: "Removed" },
              "Discount removed",
            )
          }
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "price" && order && (
        <PriceDialog
          name={order.lines.find((l) => l.id === modal.lineId)?.name ?? ""}
          currentMinor={BigInt(
            order.lines.find((l) => l.id === modal.lineId)?.unitPriceMinor ?? "0",
          )}
          reasons={menu.discountReasons}
          onApply={(price, reason) => changePrice(modal.lineId, price, reason)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "price-list" && order && (
        <PriceListDialog
          lists={menu.priceLists}
          currentId={order.priceList?.id ?? null}
          onPick={(id) =>
            void adjust(
              "price-list",
              { priceListId: id },
              `Price list: ${menu.priceLists.find((p) => p.id === id)?.name ?? "automatic"}`,
            )
          }
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "split" && order && (
        <SplitDialog order={order} onSplit={split} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "more" && (
        <MoreDialog actions={moreActions()} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "returns" && (
        <ReturnsDialog
          csrf={csrf}
          methods={menu.paymentMethods}
          reasons={menu.refundReasons}
          withApproval={withApproval}
          onDone={(slip) =>
            setNotice({
              kind: "ok",
              text: `Refunded Rs. ${rs(slip.amountMinor)}`,
              detail: `Bill ${slip.billNumber}`,
            })
          }
          onClose={() => setModal(null)}
        />
      )}
      {approvalDialog}
    </Shell>
  );
}

/** Line price, top right; a line discount strikes the gross and shows the price after it. */
function LinePrice({
  grossMinor,
  discountMinor,
  voided = false,
}: {
  grossMinor: bigint;
  discountMinor: bigint;
  voided?: boolean;
}) {
  if (discountMinor > 0n)
    return (
      <span className="shrink-0 text-right tabular-nums">
        <s className="text-muted-foreground mr-1.5 text-sm" aria-label={`was ${rs(grossMinor)}`}>
          {rs(grossMinor)}
        </s>
        <span className="text-brand font-semibold">{rs(grossMinor - discountMinor)}</span>
      </span>
    );
  return (
    <span
      className={`shrink-0 font-semibold tabular-nums ${voided ? "text-muted-foreground line-through" : ""}`}
    >
      {rs(grossMinor)}
    </span>
  );
}

function Shell({
  children,
  left,
  right,
  onLock,
}: {
  children: React.ReactNode;
  left?: React.ReactNode;
  right?: React.ReactNode;
  onLock: () => void;
}) {
  return (
    <div className="flex h-dvh flex-col">
      {/* Owner 2026-12-10: actions left, who and whether online in the middle, stall, theme and log out right. */}
      <header className="border-brand bg-ink text-ink-foreground grid min-h-16 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b-4 px-4 py-2">
        <div className="flex flex-wrap items-center gap-3">{left}</div>
        <UserStatus />
        <div className="flex items-center justify-end gap-3">
          {right}
          <ThemeToggle />
          <Button size="touch" variant="secondary" onClick={onLock}>
            <LogOut aria-hidden="true" /> Log out
          </Button>
        </div>
      </header>
      {children}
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
