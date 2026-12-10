"use client";

import type { OrderLineView, PosArea, PosTable } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState } from "react";
import { rs } from "@/lib/format";
import { useQrList } from "./qr-inbox";

export type FloorMode =
  | { kind: "open" }
  | { kind: "transfer"; orderId: string; tableIds: string[]; label: string }
  | { kind: "move"; orderId: string; tableIds: string[]; label: string; count: number }
  | { kind: "merge"; orderId: string; tableIds: string[]; label: string };

const STATUS_LABEL: Record<PosTable["status"], string> = {
  free: "Free",
  occupied: "Occupied",
  bill_printed: "Bill printed",
};
const STATUS_CLASS: Record<PosTable["status"], string> = {
  free: "border-brand/40 bg-card text-card-foreground hover:border-brand",
  occupied: "border-busy bg-busy text-busy-foreground",
  bill_printed: "border-brand bg-brand text-primary-foreground",
};

/** The kitchen's status on a busy table (M6, owner 2026-12-10). */
const FLOOR_KITCHEN_LABEL: Record<"new" | "cooking" | "ready" | "served", string> = {
  new: "Waiting",
  cooking: "Cooking",
  ready: "Ready",
  served: "Served",
};
const KITCHEN_CHIP: Record<"new" | "cooking" | "ready" | "served", string> = {
  new: "bg-white text-black",
  cooking: "bg-amber-400 text-black",
  ready: "animate-pulse bg-emerald-500 text-white",
  served: "bg-black/25 text-current",
};

/** Chairs around a tabletop, in a 100 × 64 box (owner 2026-12-09: a cleaner, drawn floor). */
function TableDrawing({ shape, seats }: { shape: PosTable["shape"]; seats: number }) {
  const n = Math.max(1, Math.min(seats, 12));
  const chairs: { x: number; y: number }[] = [];
  let top: React.ReactNode;
  if (shape === "round" || shape === "oval") {
    const rx = shape === "oval" ? 26 : 17;
    const ry = 17;
    top = <ellipse cx={50} cy={32} rx={rx} ry={ry} />;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n - Math.PI / 2;
      chairs.push({ x: 50 + (rx + 9) * Math.cos(a), y: 32 + (ry + 9) * Math.sin(a) });
    }
  } else {
    const w = shape === "long" ? 64 : 34;
    const h = shape === "long" ? 26 : 34;
    top = <rect x={50 - w / 2} y={32 - h / 2} width={w} height={h} rx={5} />;
    if (shape === "square" && n <= 4) {
      const sides = [
        { x: 50, y: 32 - h / 2 - 8 },
        { x: 50, y: 32 + h / 2 + 8 },
        { x: 50 - w / 2 - 8, y: 32 },
        { x: 50 + w / 2 + 8, y: 32 },
      ];
      chairs.push(...sides.slice(0, n));
    } else {
      const upper = Math.ceil(n / 2);
      const row = (count: number, y: number) => {
        for (let i = 0; i < count; i++) chairs.push({ x: 50 - w / 2 + (w * (i + 0.5)) / count, y });
      };
      row(upper, 32 - h / 2 - 8);
      row(n - upper, 32 + h / 2 + 8);
    }
  }
  return (
    <svg viewBox="0 0 100 64" className="h-14 w-full" aria-hidden="true">
      <g fill="currentColor" opacity={0.35}>
        {chairs.map((c, i) => (
          <circle key={i} cx={c.x} cy={c.y} r={4.5} />
        ))}
      </g>
      <g
        fill="currentColor"
        fillOpacity={0.12}
        stroke="currentColor"
        strokeOpacity={0.55}
        strokeWidth={2}
      >
        {top}
      </g>
    </svg>
  );
}

const minutes = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));

/**
 * W4 · Floor plan (FR-TBL-01..-11): areas as tabs; every table is an equal card on
 * one even grid, in the plan's row order, with its shape and chairs drawn in it.
 * The same view picks the target table for transfer, move items and merge.
 */
export function FloorPlan({
  areas,
  mode,
  userId,
  onOpenOrder,
  onNewOrder,
  onPick,
  onMerge,
  onClose,
}: {
  areas: PosArea[];
  mode: FloorMode;
  userId: string;
  onOpenOrder: (orderId: string) => void;
  onNewOrder: (table: PosTable, guests: number | undefined) => void;
  onPick: (table: PosTable) => void;
  onMerge: (tables: PosTable[]) => void;
  onClose: () => void;
}) {
  const [areaId, setAreaId] = useState(() => {
    const own =
      mode.kind !== "open"
        ? areas.find((a) => a.tables.some((t) => mode.tableIds.includes(t.id)))
        : undefined;
    return (own ?? areas[0])?.id ?? "";
  });
  const [mine, setMine] = useState(false);
  const [seating, setSeating] = useState<PosTable | null>(null);
  const [chosen, setChosen] = useState<PosTable[]>([]);
  const qrList = useQrList();
  const qr = new Set([
    ...(qrList.data?.orders ?? []).map((o) => o.tableId),
    ...(qrList.data?.calls ?? []).map((c) => c.tableId),
  ]);
  const area = areas.find((a) => a.id === areaId) ?? areas[0];
  const visible = (area?.tables ?? []).filter((t) => !mine || t.order?.waiterId === userId);
  const ownOrder = mode.kind === "open" ? null : mode.orderId;
  // The order's own tables, by id: the cached floor may not show them busy yet.
  const ownTables = mode.kind === "open" ? [] : mode.tableIds;
  const isOwn = (t: PosTable) =>
    ownTables.includes(t.id) || (t.currentOrderId !== null && t.currentOrderId === ownOrder);

  const tap = (t: PosTable) => {
    if (mode.kind === "open") {
      if (t.currentOrderId) onOpenOrder(t.currentOrderId);
      else setSeating(t);
      return;
    }
    if (isOwn(t)) return;
    if (mode.kind === "merge") {
      setChosen((c) => (c.some((x) => x.id === t.id) ? c.filter((x) => x.id !== t.id) : [...c, t]));
      return;
    }
    onPick(t);
  };

  const title =
    mode.kind === "open"
      ? "Floor plan"
      : mode.kind === "transfer"
        ? `Transfer ${mode.label} to…`
        : mode.kind === "move"
          ? `Move ${mode.count} item${mode.count === 1 ? "" : "s"} from ${mode.label} to…`
          : `Join tables to ${mode.label}`;
  const help =
    mode.kind === "open"
      ? "Tap a free table to seat guests, or a busy table to open its order."
      : mode.kind === "merge"
        ? "Tap the tables to join. Their orders move onto this one."
        : "Tap the new table. If it is busy, the items join its order.";

  const tableButton = (t: PosTable) => {
    const own = isOwn(t);
    // P2-QR: a guest's order or call waits at this table.
    const qrWaiting = qr.has(t.id);
    const picked = chosen.some((x) => x.id === t.id);
    // The order's own tables read as taken even while the cached floor still says free.
    const status = own && t.status === "free" ? "occupied" : t.status;
    // M6 (owner 2026-12-10): ready food wins over the rest of the order's status.
    const kitchen = t.order?.kitchenReady.length ? "ready" : (t.order?.kitchen ?? null);
    return (
      <button
        key={t.id}
        type="button"
        disabled={own}
        aria-pressed={mode.kind === "merge" ? picked : undefined}
        aria-label={`Table ${t.name}, ${own ? "This order" : STATUS_LABEL[t.status]}${kitchen ? `, ${FLOOR_KITCHEN_LABEL[kitchen]}` : ""}${t.linkedTo ? `, joined to ${t.linkedTo}` : ""}${t.order ? `, Rs. ${rs(t.order.totalMinor)}` : ""}${qrWaiting ? ", QR waiting" : ""}`}
        onClick={() => tap(t)}
        className={`flex h-44 flex-col rounded-2xl border-2 p-3 text-left shadow-sm transition hover:shadow-md active:scale-[0.97] disabled:opacity-70 ${STATUS_CLASS[status]} ${
          picked ? "ring-brand ring-4 ring-offset-2" : ""
        } ${kitchen === "ready" && !picked ? "ring-4 ring-emerald-500 ring-offset-2" : ""} ${
          qrWaiting && !picked ? "ring-destructive ring-4 ring-offset-2" : ""
        } ${own ? "outline-brand outline-2 outline-offset-2 outline-dashed" : ""}`}
      >
        <span className="flex items-start justify-between gap-2">
          <span className="flex items-center gap-1 text-2xl leading-none font-bold">
            {t.name}
            {qrWaiting && (
              <span
                className="bg-destructive rounded px-1 text-xs text-white"
                data-testid="table-qr"
              >
                QR
              </span>
            )}
          </span>
          <span className="rounded-full bg-current/10 px-2 py-0.5 text-xs font-semibold">
            {own
              ? "This order"
              : t.order
                ? `${minutes(t.order.openedAt)} min`
                : t.linkedTo
                  ? "Joined"
                  : "Free"}
          </span>
        </span>
        <span className="my-auto block">
          <TableDrawing shape={t.shape} seats={t.seats} />
        </span>
        {t.linkedTo ? (
          <span className="text-sm">+ joined to {t.linkedTo}</span>
        ) : t.order ? (
          <span className="flex flex-col">
            <span className="text-base font-bold tabular-nums">Rs. {rs(t.order.totalMinor)}</span>
            <span className="flex items-center justify-between gap-1">
              <span className="truncate text-xs opacity-80">
                {t.order.guests ? `${t.order.guests} guests` : ""}
                {t.order.waiterName ? ` · ${t.order.waiterName.split(" ")[0]}` : ""}
              </span>
              {kitchen && (
                <span
                  data-testid="table-kitchen"
                  className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-bold ${KITCHEN_CHIP[kitchen]}`}
                >
                  {FLOOR_KITCHEN_LABEL[kitchen]}
                </span>
              )}
            </span>
          </span>
        ) : (
          <span className="text-sm opacity-70">{t.seats} seats</span>
        )}
      </button>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[95vh] max-w-6xl flex-col" aria-describedby="floor-help">
        <div className="flex flex-wrap items-start justify-between gap-2 pr-8">
          <div>
            <DialogTitle className="text-2xl font-bold">{title}</DialogTitle>
            <DialogDescription id="floor-help" className="text-muted-foreground">
              {help}
            </DialogDescription>
          </div>
          <label className="flex h-12 items-center gap-2 text-base font-medium">
            <input
              type="checkbox"
              className="accent-brand size-5"
              checked={mine}
              onChange={(e) => setMine(e.target.checked)}
            />
            My tables
          </label>
        </div>

        <div role="tablist" aria-label="Areas" className="mt-3 flex gap-2 overflow-x-auto">
          {areas.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={a.id === area?.id}
              onClick={() => setAreaId(a.id)}
              className={`h-12 shrink-0 rounded-md border-2 px-5 text-base font-semibold ${
                a.id === area?.id ? "border-ink bg-ink text-ink-foreground" : "border-border"
              }`}
            >
              {a.name}
              <span className="ml-2 text-sm opacity-70">
                {a.tables.filter((t) => t.status !== "free").length}/{a.tables.length}
              </span>
            </button>
          ))}
        </div>

        {!area && <p className="text-muted-foreground p-6 text-center">Loading the floor…</p>}
        {area && (
          <div role="tabpanel" aria-label={area.name} className="mt-3 min-h-0 flex-1 overflow-auto">
            {/* One even grid in the plan's order, row by row (FR-TBL-01, -04). */}
            <div className="bg-muted/40 grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-4 rounded-xl border p-4">
              {[...visible].sort((a, b) => a.y - b.y || a.x - b.x).map((t) => tableButton(t))}
            </div>
            {visible.length === 0 && (
              <p className="text-muted-foreground p-6 text-center">No tables of yours here.</p>
            )}
          </div>
        )}

        <div className="text-muted-foreground mt-3 flex flex-wrap items-center gap-4 text-sm">
          {(Object.keys(STATUS_LABEL) as PosTable["status"][]).map((st) => (
            <span key={st} className="flex items-center gap-1.5">
              <span className={`inline-block size-4 rounded-md border-2 ${STATUS_CLASS[st]}`} />
              {STATUS_LABEL[st]}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-4 rounded-md bg-emerald-500" />
            Food ready
          </span>
          {mode.kind === "merge" && (
            <Button
              size="touch"
              className="ml-auto"
              disabled={chosen.length === 0}
              onClick={() => onMerge(chosen)}
            >
              Join {chosen.length || ""} table{chosen.length === 1 ? "" : "s"}
            </Button>
          )}
        </div>

        {seating && (
          <section
            aria-label={`Seat table ${seating.name}`}
            className="border-brand mt-3 rounded-lg border-2 p-3"
          >
            <p className="text-lg font-semibold">Table {seating.name} · how many guests?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {Array.from({ length: Math.max(seating.seats, 8) }, (_, i) => i + 1).map((n) => (
                <Button
                  key={n}
                  size="touch"
                  variant="outline"
                  className="w-14 border-2 text-lg"
                  onClick={() => onNewOrder(seating, n)}
                >
                  {n}
                </Button>
              ))}
              <Button
                size="touch"
                variant="secondary"
                onClick={() => onNewOrder(seating, undefined)}
              >
                Skip
              </Button>
            </div>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** FR-TBL-08: choose the lines a guest takes to another table (combos move whole). */
export function MoveItemsDialog({
  lines,
  onNext,
  onClose,
}: {
  lines: OrderLineView[];
  onNext: (lineIds: string[]) => void;
  onClose: () => void;
}) {
  const movable = lines.filter((l) => l.status !== "voided" && !l.parentLineId);
  const [ids, setIds] = useState<string[]>([]);
  const toggle = (id: string) =>
    setIds((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg" aria-describedby="move-help">
        <DialogTitle className="text-2xl font-bold">Move items</DialogTitle>
        <DialogDescription id="move-help" className="text-muted-foreground">
          Tick what moves, then choose the table.
        </DialogDescription>
        <ul className="mt-3 max-h-[50vh] space-y-2 overflow-auto">
          {movable.map((l) => (
            <li key={l.id}>
              <label className="has-checked:border-brand flex min-h-14 items-center gap-3 rounded-md border-2 px-3 text-base">
                <input
                  type="checkbox"
                  className="accent-brand size-5"
                  checked={ids.includes(l.id)}
                  onChange={() => toggle(l.id)}
                />
                <span className="flex-1">
                  {l.quantity} × {l.name}
                </span>
                <span className="tabular-nums">Rs. {rs(l.grossMinor)}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button size="touch" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button size="touch" disabled={ids.length === 0} onClick={() => onNext(ids)}>
            Choose the table
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
