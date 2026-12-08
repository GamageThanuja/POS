"use client";

import type { OrderLineView, PosArea, PosTable } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState } from "react";
import { rs } from "@/lib/format";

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
  free: "border-brand/50 bg-card text-card-foreground",
  occupied: "border-busy bg-busy text-busy-foreground",
  bill_printed: "border-brand bg-brand text-primary-foreground",
};

const minutes = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));

/**
 * W4 · Floor plan (FR-TBL-01..-11): areas as tabs; tables drawn on the area's
 * grid on tablets and desktops, a tile list in the same order on phones.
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

  const tableButton = (t: PosTable, style?: React.CSSProperties) => {
    const own = isOwn(t);
    const picked = chosen.some((x) => x.id === t.id);
    const round = t.shape === "round" || t.shape === "oval";
    // The order's own tables read as taken even while the cached floor still says free.
    const status = own && t.status === "free" ? "occupied" : t.status;
    return (
      <button
        key={t.id}
        type="button"
        style={style}
        disabled={own}
        aria-pressed={mode.kind === "merge" ? picked : undefined}
        aria-label={`Table ${t.name}, ${own ? "This order" : STATUS_LABEL[t.status]}${t.linkedTo ? `, joined to ${t.linkedTo}` : ""}${t.order ? `, Rs. ${rs(t.order.totalMinor)}` : ""}`}
        onClick={() => tap(t)}
        className={`@container flex min-h-20 flex-col items-center justify-center gap-0.5 overflow-hidden border-2 p-1 text-center shadow-sm transition active:scale-95 disabled:opacity-60 ${
          round ? "rounded-full" : "rounded-lg"
        } ${STATUS_CLASS[status]} ${picked ? "ring-brand ring-4 ring-offset-2" : ""} ${
          own ? "outline-brand outline-2 outline-dashed" : ""
        }`}
      >
        <span className="text-lg leading-none font-bold">{t.name}</span>
        {t.linkedTo ? (
          <span className="text-xs">+ {t.linkedTo}</span>
        ) : t.order ? (
          <>
            {/* Small tables show the total only (the label still reads it all). */}
            <span className="text-sm font-semibold tabular-nums @max-[7rem]:text-xs">
              <span className="@max-[7rem]:hidden">Rs. </span>
              {rs(t.order.totalMinor)}
            </span>
            <span className="text-xs opacity-80 @max-[8rem]:hidden">
              {t.order.guests ? `${t.order.guests} · ` : ""}
              {minutes(t.order.openedAt)} min
              {t.order.waiterName ? ` · ${t.order.waiterName.split(" ")[0]}` : ""}
            </span>
          </>
        ) : (
          <span className="text-xs opacity-70">{t.seats} seats</span>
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
            {/* Tablets and desktops: the drawn plan (FR-TBL-01). */}
            <div
              className="bg-muted/40 relative hidden w-full rounded-lg border md:block"
              style={{ aspectRatio: `${area.gridW} / ${area.gridH}` }}
            >
              {visible.map((t) =>
                tableButton(t, {
                  position: "absolute",
                  left: `${(t.x / area.gridW) * 100}%`,
                  top: `${(t.y / area.gridH) * 100}%`,
                  width: `${(t.w / area.gridW) * 100}%`,
                  height: `${(t.h / area.gridH) * 100}%`,
                  minHeight: 0,
                }),
              )}
            </div>
            {/* Phones: tiles in the same order (FR-TBL-04). */}
            <div className="grid grid-cols-3 gap-2 md:hidden">
              {visible.map((t) => tableButton(t))}
            </div>
            {visible.length === 0 && (
              <p className="text-muted-foreground p-6 text-center">No tables of yours here.</p>
            )}
          </div>
        )}

        <div className="text-muted-foreground mt-3 flex flex-wrap items-center gap-4 text-sm">
          {(Object.keys(STATUS_LABEL) as PosTable["status"][]).map((st) => (
            <span key={st} className="flex items-center gap-1.5">
              <span className={`inline-block size-4 rounded border-2 ${STATUS_CLASS[st]}`} />
              {STATUS_LABEL[st]}
            </span>
          ))}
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
