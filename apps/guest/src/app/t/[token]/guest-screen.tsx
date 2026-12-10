"use client";

import type {
  GuestAddonGroup,
  GuestMenuItem,
  GuestOrderLine,
  GuestView,
  TableCallKind,
} from "@pos/contracts/qr";
import { QR_LIMITS } from "@pos/contracts/qr";
import { newId } from "@pos/core/id";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Check,
  ChefHat,
  CircleAlert,
  Clock,
  Hand,
  Minus,
  Plus,
  Receipt,
  Search,
  ShoppingCart,
  Sparkles,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { rs } from "@/lib/format";

/**
 * A table's QR menu on a guest's phone (docs/plans/P2-QR.md; FR-QR-02 … -07).
 * Owner 2026-12-11: compact, with a cart icon, and messages that fade in 2 s.
 * Browse, fill the cart, send it, follow the order, call a waiter or ask for
 * the bill. The page polls every 5 seconds; prices are a preview and the bill
 * adds service charge and VAT.
 */

interface CartLine {
  key: string;
  itemId: string;
  quantity: number;
  addonOptionIds: string[];
  note: string;
}

class ApiError extends Error {}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/g/api/t/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as
    (T & { error?: undefined }) | { error: { message: string } } | null;
  if (!res.ok || !data || ("error" in data && data.error))
    throw new ApiError(
      data && "error" in data && data.error ? data.error.message : "Couldn't reach the restaurant.",
    );
  return data as T;
}

const KITCHEN = {
  ordered: { label: "Ordered", className: "bg-slate-100 text-slate-700" },
  preparing: { label: "Preparing", className: "bg-amber-100 text-amber-800" },
  ready: { label: "Ready", className: "bg-emerald-100 text-emerald-800" },
  served: { label: "Served", className: "bg-sky-100 text-sky-800" },
} as const;

const REQUEST = {
  pending: { label: "Waiting for a waiter to confirm", icon: Clock, tone: "text-amber-700" },
  queued: { label: "Sending to the kitchen", icon: ChefHat, tone: "text-sky-700" },
  sent: { label: "Sent to the kitchen", icon: Check, tone: "text-emerald-700" },
  rejected: { label: "Not accepted", icon: CircleAlert, tone: "text-destructive" },
} as const;

/** Success messages fade after 2 s (owner 2026-12-11); problems stay a little longer. */
type Toast = { kind: "ok" | "error"; text: string } | null;
function useToast() {
  const [toast, setToast] = useState<Toast>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === "ok" ? 2000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, setToast] as const;
}

/** A soft colour per dish name, so the list reads at a glance without photos. */
const TILE_HUES = [200, 168, 28, 340, 262, 45, 140, 12];
function tileStyle(name: string): React.CSSProperties {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = TILE_HUES[h % TILE_HUES.length]!;
  return {
    background: `linear-gradient(135deg, hsl(${hue} 85% 92%), hsl(${(hue + 30) % 360} 80% 84%))`,
    color: `hsl(${hue} 55% 28%)`,
  };
}
const initials = (name: string) =>
  name
    .replace(/\(.*?\)/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function GuestScreen({ token }: { token: string }) {
  const qc = useQueryClient();
  const view = useQuery({
    queryKey: ["guest", token],
    queryFn: () => api<GuestView>(encodeURIComponent(token)),
    refetchInterval: 5_000,
  });
  const [tab, setTab] = useState<"menu" | "order">("menu");
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState<GuestMenuItem | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [note, setNote] = useState("");
  const [toast, setToast] = useToast();
  const [bump, setBump] = useState(0);
  // One id per cart send, so a retry after a lost answer is not a second order.
  const [orderId, setOrderId] = useState(() => newId());

  const send = useMutation({
    mutationFn: () =>
      api<{ status: "pending" | "queued" }>(`${encodeURIComponent(token)}/orders`, {
        id: orderId,
        note: note.trim() || undefined,
        lines: cart.map((l) => ({
          id: newIdFor(l.key),
          itemId: l.itemId,
          quantity: l.quantity,
          addonOptionIds: l.addonOptionIds,
          note: l.note.trim() || undefined,
        })),
      }),
    onSuccess: (r) => {
      setCart([]);
      setNote("");
      setCartOpen(false);
      setOrderId(newId());
      setTab("order");
      setToast({
        kind: "ok",
        text: r.status === "pending" ? "Order sent! A waiter will confirm it." : "Order sent!",
      });
      void qc.invalidateQueries({ queryKey: ["guest", token] });
    },
    onError: (e) => setToast({ kind: "error", text: e.message }),
  });

  const call = useMutation({
    mutationFn: (kind: TableCallKind) => api(`${encodeURIComponent(token)}/calls`, { kind }),
    onSuccess: (_r, kind) => {
      setHelpOpen(false);
      setToast({
        kind: "ok",
        text: kind === "bill" ? "A waiter will bring your bill." : "A waiter is on the way.",
      });
      void qc.invalidateQueries({ queryKey: ["guest", token] });
    },
    onError: (e) => setToast({ kind: "error", text: e.message }),
  });

  const v = view.data;
  const items = useMemo(() => new Map((v?.items ?? []).map((i) => [i.id, i])), [v?.items]);
  const groups = useMemo(
    () => new Map((v?.addonGroups ?? []).map((g) => [g.id, g])),
    [v?.addonGroups],
  );

  if (view.isPending)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-8">
        <UtensilsCrossed className="text-primary size-10 animate-pulse" aria-hidden />
        <p className="text-muted-foreground text-sm">Loading the menu…</p>
      </main>
    );
  if (!v)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-2 p-8 text-center">
        <CircleAlert className="text-destructive size-10" aria-hidden />
        <h1 className="text-lg font-semibold">Can&apos;t open this table</h1>
        <p className="text-muted-foreground text-sm">
          {view.error?.message ?? "Please ask a waiter."}
        </p>
      </main>
    );

  const priceOf = (l: CartLine) => {
    const item = items.get(l.itemId);
    if (!item) return 0n;
    const extra = l.addonOptionIds.reduce((sum, id) => {
      for (const g of groups.values()) {
        const o = g.options.find((x) => x.id === id);
        if (o) return sum + BigInt(o.priceMinor);
      }
      return sum;
    }, 0n);
    return (BigInt(item.priceMinor) + extra) * BigInt(l.quantity);
  };
  const cartTotal = cart.reduce((s, l) => s + priceOf(l), 0n);
  const cartCount = cart.reduce((s, l) => s + l.quantity, 0);
  const open = v.closed === null;
  const called = (kind: TableCallKind) => v.calls.some((c) => c.kind === kind);
  const waiting = v.requests.filter((r) => r.status === "pending" || r.status === "queued").length;

  /** A dish without choices is one plain line in the cart: tapping + adds to it. */
  const isPlain = (l: CartLine, itemId: string) =>
    l.itemId === itemId && l.addonOptionIds.length === 0 && !l.note;
  const addPlain = (item: GuestMenuItem, delta: number) => {
    setCart((c) => {
      const line = c.find((l) => isPlain(l, item.id));
      if (!line)
        return delta > 0
          ? [...c, { key: newId(), itemId: item.id, quantity: 1, addonOptionIds: [], note: "" }]
          : c;
      const q = Math.min(QR_LIMITS.maxQuantity, line.quantity + delta);
      return q <= 0
        ? c.filter((l) => l.key !== line.key)
        : c.map((l) => (l.key === line.key ? { ...l, quantity: q } : l));
    });
    if (delta > 0) setBump((b) => b + 1);
  };

  const term = query.trim().toLowerCase();
  const activeCategory = category ?? v.categories[0]?.id ?? null;
  const shown = term
    ? v.items.filter(
        (i) => i.name.toLowerCase().includes(term) || i.description?.toLowerCase().includes(term),
      )
    : v.items.filter((i) => i.categoryId === activeCategory);

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col pb-24">
      <header className="from-primary sticky top-0 z-20 bg-gradient-to-br to-[var(--deep)] px-4 pt-3 pb-2 text-white shadow-md">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-white/20">
            <UtensilsCrossed className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[11px] tracking-widest uppercase opacity-80">
              {v.outlet.name}
            </p>
            <h1 className="text-lg font-bold">Table {v.table.name}</h1>
          </div>
          {open && (
            <button
              onClick={() => setHelpOpen(true)}
              aria-label="Call a waiter or ask for the bill"
              className="relative grid size-10 place-items-center rounded-full bg-white/15 active:scale-95"
            >
              <BellRing className="size-5" aria-hidden />
              {v.calls.length > 0 && (
                <span className="absolute top-1.5 right-1.5 size-2.5 animate-ping rounded-full bg-amber-300" />
              )}
            </button>
          )}
          <button
            key={bump}
            onClick={() => setCartOpen(true)}
            disabled={cartCount === 0}
            aria-label={`Cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}`}
            className={`relative grid size-10 place-items-center rounded-full bg-white text-[var(--deep)] active:scale-95 disabled:bg-white/15 disabled:text-white ${bump ? "cart-bump" : ""}`}
          >
            <ShoppingCart className="size-5" aria-hidden />
            {cartCount > 0 && (
              <span className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-[var(--deep)] tabular-nums">
                {cartCount}
              </span>
            )}
          </button>
        </div>
        <nav
          className="mt-2 grid grid-cols-2 gap-1 rounded-full bg-white/15 p-1 text-sm"
          role="tablist"
        >
          {(["menu", "order"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-full py-1 font-semibold transition ${tab === t ? "bg-white text-[var(--deep)] shadow" : "opacity-90"}`}
            >
              {t === "menu" ? "Menu" : "My order"}
              {t === "order" && (waiting > 0 || v.lines.length > 0) && (
                <span
                  className={`ml-1.5 rounded-full px-1.5 text-[11px] ${tab === t ? "bg-primary text-white" : "bg-white/25"}`}
                >
                  {waiting > 0 ? `${waiting} waiting` : v.lines.length}
                </span>
              )}
            </button>
          ))}
        </nav>
      </header>

      {v.closed && (
        <p
          role="status"
          className="mx-4 mt-3 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
        >
          <Hand className="mt-0.5 size-4 shrink-0" aria-hidden />
          {v.closed === "qr_off"
            ? "Ordering from your phone is off right now. Browse the menu and ask a waiter to order."
            : "This table's bill is closed. Please ask a waiter."}
        </p>
      )}

      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-[116px] z-50 flex justify-center px-4"
      >
        {toast && (
          <p
            key={toast.text}
            role={toast.kind === "error" ? "alert" : "status"}
            className={`toast-pop flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium shadow-lg ${
              toast.kind === "error" ? "bg-destructive text-white" : "bg-emerald-600 text-white"
            }`}
          >
            {toast.kind === "error" ? (
              <CircleAlert className="size-4" aria-hidden />
            ) : (
              <Sparkles className="size-4" aria-hidden />
            )}
            {toast.text}
          </p>
        )}
      </div>

      {tab === "menu" ? (
        <main className="flex-1">
          <div className="bg-background/95 sticky top-[104px] z-10 space-y-2 px-4 pt-3 pb-2 backdrop-blur">
            <label className="bg-card flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm">
              <Search className="text-muted-foreground size-4" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the menu"
                aria-label="Search the menu"
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
              {query && (
                <button onClick={() => setQuery("")} aria-label="Clear the search">
                  <X className="size-4" />
                </button>
              )}
            </label>
            {!term && (
              <div
                className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4"
                role="tablist"
                aria-label="Categories"
              >
                {v.categories.map((c) => (
                  <button
                    key={c.id}
                    role="tab"
                    aria-selected={c.id === activeCategory}
                    onClick={() => setCategory(c.id)}
                    className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium transition ${
                      c.id === activeCategory
                        ? "bg-primary text-primary-foreground shadow"
                        : "bg-card text-foreground border"
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <ul className="space-y-2 px-4 pt-1">
            {shown.map((i) => {
              const line =
                i.addonGroupIds.length === 0 ? cart.find((l) => isPlain(l, i.id)) : undefined;
              const inCart = cart
                .filter((l) => l.itemId === i.id)
                .reduce((s, l) => s + l.quantity, 0);
              return (
                <li
                  key={i.id}
                  className={`bg-card flex items-center gap-3 rounded-2xl border p-2.5 shadow-sm ${i.soldOut ? "opacity-55" : ""} ${inCart ? "border-primary/50" : ""}`}
                >
                  <span
                    aria-hidden
                    style={tileStyle(i.name)}
                    className="grid size-12 shrink-0 place-items-center rounded-xl text-sm font-bold"
                  >
                    {initials(i.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{i.name}</span>
                    {i.description && (
                      <span className="text-muted-foreground block truncate text-xs">
                        {i.description}
                      </span>
                    )}
                    <span className="text-primary block text-sm font-semibold tabular-nums">
                      {i.soldOut ? "Sold out" : rs(i.priceMinor)}
                    </span>
                  </span>
                  {open &&
                    !i.soldOut &&
                    (line ? (
                      <Stepper
                        value={line.quantity}
                        label={i.name}
                        onChange={(q) => addPlain(i, q - line.quantity)}
                      />
                    ) : (
                      <button
                        onClick={() =>
                          i.addonGroupIds.length === 0 ? addPlain(i, 1) : setPicking(i)
                        }
                        aria-label={`Add ${i.name}`}
                        className="bg-primary relative grid size-9 shrink-0 place-items-center rounded-full text-white shadow active:scale-90"
                      >
                        <Plus className="size-5" aria-hidden />
                        {inCart > 0 && (
                          <span className="absolute -top-1 -right-1 grid min-w-4 place-items-center rounded-full bg-amber-400 px-1 text-[10px] font-bold text-[var(--deep)]">
                            {inCart}
                          </span>
                        )}
                      </button>
                    ))}
                </li>
              );
            })}
            {shown.length === 0 && (
              <li className="text-muted-foreground py-10 text-center text-sm">
                Nothing matches “{query}”.
              </li>
            )}
          </ul>
        </main>
      ) : (
        <OrderTab
          v={v}
          open={open}
          called={called}
          busy={call.isPending}
          onCall={(k) => call.mutate(k)}
          onMenu={() => setTab("menu")}
        />
      )}

      {cartCount > 0 && open && !cartOpen && (
        <button
          onClick={() => setCartOpen(true)}
          className="bg-primary toast-pop fixed inset-x-4 bottom-4 z-20 mx-auto flex max-w-md items-center gap-3 rounded-full py-2.5 pr-5 pl-2.5 font-semibold text-white shadow-xl"
        >
          <span className="relative grid size-9 place-items-center rounded-full bg-white/20">
            <ShoppingCart className="size-5" aria-hidden />
            <span className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-[var(--deep)]">
              {cartCount}
            </span>
          </span>
          <span className="flex-1 text-left">View cart</span>
          <span className="tabular-nums">{rs(cartTotal)}</span>
        </button>
      )}

      {picking && (
        <ItemSheet
          item={picking}
          groups={picking.addonGroupIds.flatMap((id) => groups.get(id) ?? [])}
          onClose={() => setPicking(null)}
          onAdd={(l) => {
            setCart((c) => [...c, { ...l, key: newId() }]);
            setBump((b) => b + 1);
            setPicking(null);
          }}
        />
      )}

      {helpOpen && (
        <Sheet title="Need something?" onClose={() => setHelpOpen(false)}>
          <CallButtons
            called={called}
            busy={call.isPending}
            canBill={v.lines.length > 0}
            onCall={(k) => call.mutate(k)}
          />
        </Sheet>
      )}

      {cartOpen && (
        <Sheet title="Your cart" onClose={() => setCartOpen(false)}>
          <ul className="divide-y">
            {cart.map((l) => {
              const item = items.get(l.itemId);
              const addons = l.addonOptionIds.flatMap((id) =>
                [...groups.values()].flatMap((g) => g.options.filter((o) => o.id === id)),
              );
              return (
                <li key={l.key} className="flex items-center gap-3 py-2.5">
                  <span
                    aria-hidden
                    style={tileStyle(item?.name ?? "")}
                    className="grid size-10 shrink-0 place-items-center rounded-lg text-xs font-bold"
                  >
                    {initials(item?.name ?? "?")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{item?.name}</span>
                    {(addons.length > 0 || l.note) && (
                      <span className="text-muted-foreground block truncate text-xs">
                        {[...addons.map((a) => a.name), l.note].filter(Boolean).join(" · ")}
                      </span>
                    )}
                    <span className="text-primary text-xs font-semibold tabular-nums">
                      {rs(priceOf(l))}
                    </span>
                  </span>
                  <Stepper
                    value={l.quantity}
                    label={item?.name ?? "item"}
                    onChange={(q) =>
                      setCart((c) =>
                        q === 0
                          ? c.filter((x) => x.key !== l.key)
                          : c.map((x) => (x.key === l.key ? { ...x, quantity: q } : x)),
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
          {cart.length === 0 && (
            <p className="text-muted-foreground py-6 text-center text-sm">Your cart is empty.</p>
          )}
          <input
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 200))}
            placeholder="Note for the kitchen (optional)"
            aria-label="Note for the kitchen"
            className="bg-background mt-2 w-full rounded-xl border px-3 py-2 text-sm"
          />
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-muted-foreground text-xs">
              Service charge and VAT on the bill
            </span>
            <span className="text-lg font-bold tabular-nums">{rs(cartTotal)}</span>
          </div>
          <button
            onClick={() => send.mutate()}
            disabled={send.isPending || cart.length === 0 || cart.length > QR_LIMITS.maxLines}
            className="bg-primary mt-3 flex w-full items-center justify-center gap-2 rounded-full p-3.5 font-semibold text-white shadow-lg active:scale-[0.98] disabled:opacity-60"
          >
            <ChefHat className="size-5" aria-hidden />
            {send.isPending ? "Sending…" : "Send order"}
          </button>
        </Sheet>
      )}
    </div>
  );
}

function OrderTab({
  v,
  open,
  called,
  busy,
  onCall,
  onMenu,
}: {
  v: GuestView;
  open: boolean;
  called: (k: TableCallKind) => boolean;
  busy: boolean;
  onCall: (k: TableCallKind) => void;
  onMenu: () => void;
}) {
  const recent = v.requests.slice(0, 3);
  return (
    <main className="flex-1 space-y-3 p-4">
      {recent.length > 0 && (
        <section aria-label="Your orders from this phone" className="space-y-1.5">
          {recent.map((r) => {
            const s = REQUEST[r.status];
            const Icon = s.icon;
            return (
              <p
                key={r.id}
                className={`bg-card flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium ${s.tone}`}
              >
                <Icon
                  className={`size-4 shrink-0 ${r.status === "pending" ? "animate-pulse" : ""}`}
                  aria-hidden
                />
                <span className="flex-1">
                  {s.label}
                  {r.rejectReason ? `: ${r.rejectReason}` : ""}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {new Date(r.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </p>
            );
          })}
        </section>
      )}

      {v.lines.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <UtensilsCrossed className="text-primary/50 size-10" aria-hidden />
          <p className="text-muted-foreground text-sm">Nothing on your table yet.</p>
          <button onClick={onMenu} className="text-primary text-sm font-semibold">
            Browse the menu
          </button>
        </div>
      ) : (
        <section
          aria-label="Your table's order"
          className="bg-card rounded-2xl border p-3 shadow-sm"
        >
          <ul className="divide-y">
            {v.lines.map((l) => (
              <OrderLine key={l.id} l={l} />
            ))}
          </ul>
          <p className="mt-2 flex justify-between border-t pt-2 font-bold">
            <span>Items</span>
            <span className="tabular-nums">{rs(v.itemsTotalMinor)}</span>
          </p>
          <p className="text-muted-foreground text-xs">
            Service charge and VAT are added to the bill.
          </p>
        </section>
      )}

      {open && (
        <CallButtons called={called} busy={busy} canBill={v.lines.length > 0} onCall={onCall} />
      )}
    </main>
  );
}

function OrderLine({ l }: { l: GuestOrderLine }) {
  const k = l.kitchen ? KITCHEN[l.kitchen] : null;
  return (
    <li className="flex items-center gap-2 py-2 text-sm">
      <span className="text-primary w-7 font-bold tabular-nums">{l.quantity}×</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{l.name}</span>
        {l.addons.length > 0 && (
          <span className="text-muted-foreground block truncate text-xs">
            {l.addons.join(", ")}
          </span>
        )}
      </span>
      {k && (
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${k.className}`}>
          {k.label}
        </span>
      )}
      <span className="w-20 text-right tabular-nums">{rs(l.amountMinor)}</span>
    </li>
  );
}

/** Call waiter / Ask for the bill (FR-QR-07). The bill needs something on the table. */
function CallButtons({
  called,
  busy,
  canBill,
  onCall,
}: {
  called: (k: TableCallKind) => boolean;
  busy: boolean;
  canBill: boolean;
  onCall: (k: TableCallKind) => void;
}) {
  const buttons = [
    { kind: "waiter", icon: BellRing, label: "Call waiter", done: "Waiter called" },
    { kind: "bill", icon: Receipt, label: "Ask for the bill", done: "Bill asked for" },
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-2">
      {buttons.map((b) => {
        const done = called(b.kind);
        const Icon = b.icon;
        return (
          <button
            key={b.kind}
            onClick={() => onCall(b.kind)}
            disabled={done || busy || (b.kind === "bill" && !canBill)}
            className={`flex flex-col items-center gap-1 rounded-2xl border p-3 text-sm font-semibold transition active:scale-95 ${
              done
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "bg-card disabled:opacity-50"
            }`}
          >
            <Icon className={`size-6 ${done ? "" : "text-primary"}`} aria-hidden />
            {done ? b.done : b.label}
          </button>
        );
      })}
    </div>
  );
}

/** Line ids are fixed per cart line, so a retried send reuses them. */
const lineIds = new Map<string, string>();
function newIdFor(key: string): string {
  let id = lineIds.get(key);
  if (!id) {
    id = newId();
    lineIds.set(key, id);
  }
  return id;
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => panel.current?.focus(), []);
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="sheet-up bg-card mx-auto max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-4 pt-2 outline-none"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-300" aria-hidden />
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1 hover:bg-slate-100"
          >
            <X className="size-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Stepper({
  value,
  label,
  onChange,
  min = 0,
}: {
  value: number;
  label: string;
  onChange: (v: number) => void;
  min?: number;
}) {
  return (
    <span className="bg-primary/10 flex items-center gap-1 rounded-full p-0.5">
      <button
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label={`One less ${label}`}
        className="text-primary grid size-7 place-items-center rounded-full bg-white shadow-sm active:scale-90"
      >
        <Minus className="size-4" />
      </button>
      <span className="w-5 text-center text-sm font-bold tabular-nums">{value}</span>
      <button
        onClick={() => onChange(Math.min(QR_LIMITS.maxQuantity, value + 1))}
        aria-label={`One more ${label}`}
        className="bg-primary grid size-7 place-items-center rounded-full text-white shadow-sm active:scale-90"
      >
        <Plus className="size-4" />
      </button>
    </span>
  );
}

function ItemSheet({
  item,
  groups,
  onClose,
  onAdd,
}: {
  item: GuestMenuItem;
  groups: GuestAddonGroup[];
  onClose: () => void;
  onAdd: (l: Omit<CartLine, "key">) => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const missing = groups.find((g) => {
    const n = g.options.filter((o) => chosen.includes(o.id)).length;
    return n < Math.max(g.minChoices, g.required ? 1 : 0);
  });
  const toggle = (g: GuestAddonGroup, id: string) =>
    setChosen((c) => {
      if (c.includes(id)) return c.filter((x) => x !== id);
      const inGroup = g.options.map((o) => o.id);
      if (g.maxChoices === 1) return [...c.filter((x) => !inGroup.includes(x)), id];
      return c.filter((x) => inGroup.includes(x)).length >= g.maxChoices ? c : [...c, id];
    });
  const extra = groups
    .flatMap((g) => g.options)
    .filter((o) => chosen.includes(o.id))
    .reduce((s, o) => s + BigInt(o.priceMinor), 0n);

  return (
    <Sheet title={item.name} onClose={onClose}>
      {item.description && <p className="text-muted-foreground text-sm">{item.description}</p>}
      {groups.map((g) => (
        <fieldset key={g.id} className="mt-3">
          <legend className="text-sm font-semibold">
            {g.name}
            <span className="text-muted-foreground ml-1 text-xs font-normal">
              {g.required || g.minChoices > 0 ? "required" : "optional"}
              {g.maxChoices > 1 ? ` · up to ${g.maxChoices}` : ""}
            </span>
          </legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {g.options.map((o) => (
              <button
                key={o.id}
                aria-pressed={chosen.includes(o.id)}
                onClick={() => toggle(g, o.id)}
                className={`rounded-full border px-3 py-1 text-sm transition ${chosen.includes(o.id) ? "bg-primary border-primary text-white" : ""}`}
              >
                {o.name}
                {o.priceMinor !== "0" ? ` +${rs(o.priceMinor)}` : ""}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      <input
        value={note}
        onChange={(e) => setNote(e.target.value.slice(0, 100))}
        className="bg-background mt-3 w-full rounded-xl border px-3 py-2 text-sm"
        placeholder="Note, e.g. no chilli (optional)"
        aria-label="Note"
      />
      <div className="mt-4 flex items-center justify-between gap-3">
        <Stepper value={quantity} label={item.name} min={1} onChange={setQuantity} />
        <button
          disabled={!!missing}
          onClick={() => onAdd({ itemId: item.id, quantity, addonOptionIds: chosen, note })}
          className="bg-primary flex-1 rounded-full px-5 py-3 font-semibold text-white shadow-lg disabled:opacity-60"
        >
          {missing
            ? `Choose ${missing.name}`
            : `Add to cart · ${rs((BigInt(item.priceMinor) + extra) * BigInt(quantity))}`}
        </button>
      </div>
    </Sheet>
  );
}
