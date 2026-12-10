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
import { LayoutGrid, ListOrdered, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { AppHeader } from "@/components/app-header";
import { ApprovalCancelled, useApproval } from "@/components/approval";
import { useSession } from "@/components/session-provider";
import { StallSelect } from "@/components/stall-select";
import { api, ApiClientError } from "@/lib/api-client";
import { hhmm, rs } from "@/lib/format";
import { useRealtime } from "@/lib/use-realtime";
import { useStoredChoice } from "@/lib/use-stored-choice";
import { AddonDialog } from "./addon-dialog";
import { DeliveryDialog } from "./delivery-dialog";
import { FloorPlan, MoveItemsDialog, type FloorMode } from "./floor-plan";
import { CategoryRail, MenuItems, SendPayBar } from "./menu-panel";
import {
  comboPriceFor,
  contextFromOrder,
  discountLabel,
  missingDetails,
  previewTotals,
  TYPE_LABEL,
  unitPriceFor,
  type DraftLine,
  type OrderContext,
} from "./model";
import { moreActions, ownTableIds } from "./more-actions";
import { NoteDialog } from "./note-dialog";
import { OpenOrdersDialog } from "./open-orders-dialog";
import {
  ComboDialog,
  DiscountDialog,
  MoreDialog,
  OpenItemDialog,
  PriceDialog,
  PriceListDialog,
} from "./order-dialogs";
import { DraftRound, KitchenChips, SentRounds, SplitParts } from "./order-lines";
import { OrderTotals, OrderTypeBar } from "./order-totals";
import { PaymentDialog } from "./payment-dialog";
import { ReceiptDialog } from "./receipt-dialog";
import { ReturnsDialog } from "./returns-dialog";
import { SplitDialog, type SplitRequest } from "./split-dialog";
import { QrAlerts, QrInbox } from "./qr-inbox";
import { AlertStack, NoticeToast, ReadyToast, useNotice, useReadyAlert } from "./toasts";
import { VoidDialog } from "./void-dialog";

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
  const [stall, storeStall] = useStoredChoice(STALL_KEY);
  const chooseStall = (id: string) => {
    storeStall(id);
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
  const [notice, setNotice] = useNotice();
  const readyAlert = useReadyAlert(ordersQ.data?.orders ?? []);
  const [qrOpen, setQrOpen] = useState(false);
  const canApproveQr = session.user.role !== "kitchen";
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
      <Shell onLogOut={() => void lock("manual")}>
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
      <Shell onLogOut={() => void lock("manual")}>
        <main className="flex flex-1 items-center justify-center text-lg">Loading the menu…</main>
      </Shell>
    );
  }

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

  const more = () =>
    moreActions(
      { order, type, hasDrafts: drafts.length > 0, canPay },
      {
        discount: () => setModal({ kind: "discount", lineId: null }),
        openItem: () => setModal({ kind: "open-item" }),
        priceList: () => setModal({ kind: "price-list" }),
        guestBill: () => void printPreBill(),
        split: () => setModal({ kind: "split" }),
        unsplit: () => void adjust("unsplit", {}, "Split undone"),
        floor: (mode) => setModal({ kind: "floor", mode }),
        moveItems: () => setModal({ kind: "move-items" }),
        release: () => void adjust("release", {}, "Table released"),
        returns: () => setModal({ kind: "returns" }),
        voidOrder: () => setModal({ kind: "void-order" }),
      },
    );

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
      onLogOut={() => void lock("manual")}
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
          <QrInbox csrf={csrf} canApprove={canApproveQr} open={qrOpen} onOpenChange={setQrOpen} />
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
              {order && <KitchenChips order={order} />}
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
            <SentRounds
              lines={sentLines}
              selected={selectedSent}
              onSelect={setSelectedSent}
              onDiscount={(lineId) => setModal({ kind: "discount", lineId })}
              onPrice={(lineId) => setModal({ kind: "price", lineId })}
              onVoid={(l) => setModal({ kind: "void-line", lineId: l.id, name: l.name })}
            />
            <DraftRound
              drafts={drafts}
              round={order ? nextRound : null}
              selected={selected}
              onSelect={setSelected}
              onQty={changeQty}
              onNote={(lineId) => setModal({ kind: "note", lineId })}
              onRemove={(id) => setDrafts((ds) => ds.filter((x) => x.id !== id))}
            />
          </div>

          {order && (
            <SplitParts
              parts={order.splits}
              canPay={canPay}
              onPrint={(billId) => void printPart(billId)}
              onPay={(part) => setModal({ kind: "pay", order, part })}
            />
          )}

          <OrderTotals
            totals={totals}
            order={order}
            serviceChargePercent={menu.totals.serviceCharge?.ratePercent ?? null}
          />
          <OrderTypeBar
            type={type}
            locked={order !== null}
            onChoose={chooseType}
            onMore={() => setModal({ kind: "more" })}
          />
        </section>

        <CategoryRail
          categories={shownCategories}
          current={q ? null : (currentCategory ?? null)}
          onPick={(id) => {
            setCategory(id);
            setSearch("");
          }}
        />

        {/* Items and actions (right) */}
        <section aria-label="Menu" className="flex min-h-0 flex-col">
          <MenuItems
            items={visible}
            type={type}
            search={search}
            flash={flash}
            onSearch={setSearch}
            onTap={tapItem}
            onOpenItem={() => setModal({ kind: "open-item" })}
          />
          <SendPayBar
            draftCount={drafts.reduce((a, d) => a + d.qty, 0)}
            busy={busy}
            showPay={canPay}
            canPay={canPayNow}
            preparing={preparing}
            onSend={() => void onSend()}
            onPay={onPay}
          />
        </section>
      </div>

      <AlertStack>
        {!qrOpen && (
          <QrAlerts csrf={csrf} canApprove={canApproveQr} onReview={() => setQrOpen(true)} />
        )}
        {readyAlert.shown && readyAlert.ready.length > 0 && (
          <ReadyToast
            orders={readyAlert.ready}
            onOpen={() => {
              readyAlert.hide();
              if (readyAlert.ready.length === 1) openOrder(readyAlert.ready[0]!.id);
              else setModal({ kind: "floor", mode: { kind: "open" } });
            }}
          />
        )}
      </AlertStack>
      <NoticeToast notice={notice} />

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
      {modal?.kind === "more" && <MoreDialog actions={more()} onClose={() => setModal(null)} />}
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

/** The POS page: the shared header over the screen. */
function Shell({
  children,
  left,
  right,
  onLogOut,
}: {
  children: React.ReactNode;
  left?: React.ReactNode;
  right?: React.ReactNode;
  onLogOut: () => void;
}) {
  return (
    <div className="flex h-dvh flex-col">
      <AppHeader left={left} right={right} onLogOut={onLogOut} />
      {children}
    </div>
  );
}
