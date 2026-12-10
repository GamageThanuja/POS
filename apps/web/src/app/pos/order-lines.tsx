"use client";

import type { OrderLineView, OrderView, SplitPartView } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Minus, Plus, StickyNote, Trash2 } from "lucide-react";
import { hhmm, rs } from "@/lib/format";
import { discountLabel, KITCHEN_BADGE, KITCHEN_LABEL, type DraftLine } from "./model";

const card = (on: boolean) =>
  `my-1.5 cursor-pointer rounded-lg border-2 px-2.5 py-1.5 shadow-sm ${on ? "border-brand bg-brand-soft" : "bg-card border-border hover:border-brand/50"}`;

/** A click anywhere on the card toggles it, except on its own buttons. */
const toggleOnCard = (toggle: () => void) => (e: React.MouseEvent) => {
  if ((e.target as HTMLElement).closest("button")) return;
  toggle();
};

/** Each station's kitchen status, and when it promised the food (FR-KIT-13). */
export function KitchenChips({ order }: { order: OrderView }) {
  if (order.kitchen.stations.length === 0) return null;
  return (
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
  );
}

/** The sent lines, round by round; a selected line offers discount, price and void. */
export function SentRounds({
  lines,
  selected,
  onSelect,
  onDiscount,
  onPrice,
  onVoid,
}: {
  lines: readonly OrderLineView[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onDiscount: (lineId: string) => void;
  onPrice: (lineId: string) => void;
  onVoid: (line: OrderLineView) => void;
}) {
  const rounds = [...new Set(lines.map((l) => l.roundNumber ?? 0))];
  return rounds.map((r) => (
    <div key={r} className="mb-3">
      <p className="text-muted-foreground text-xs font-bold tracking-wide uppercase">
        Round {r} · sent
      </p>
      {lines
        .filter((l) => (l.roundNumber ?? 0) === r && !l.parentLineId)
        .map((l) => {
          const voided = l.status === "voided";
          const parts = lines.filter((c) => c.parentLineId === l.id);
          const on = selected === l.id && !voided;
          const toggle = () => onSelect(on ? null : l.id);
          return (
            <div key={l.id} onClick={toggleOnCard(toggle)} className={card(on)}>
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  disabled={voided}
                  aria-expanded={on}
                  onClick={toggle}
                  className={`flex-1 text-left ${voided ? "text-muted-foreground line-through" : ""}`}
                >
                  <span className="block text-base">
                    {l.quantity} × {l.name}
                    {l.isOpenItem && (
                      <span className="text-muted-foreground text-xs"> · open item</span>
                    )}
                    {l.priceOverridden && (
                      <span className="text-muted-foreground text-xs"> · price changed</span>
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
                        onClick={() => onDiscount(l.id)}
                      >
                        {l.discount ? "Change discount" : "Discount"}
                      </Button>
                      <Button
                        variant="outline"
                        className="h-10 border-2"
                        onClick={() => onPrice(l.id)}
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
                      onClick={() => onVoid(l)}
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
  ));
}

/** The lines not sent yet: quantity while selected, a note for the kitchen, remove. */
export function DraftRound({
  drafts,
  round,
  selected,
  onSelect,
  onQty,
  onNote,
  onRemove,
}: {
  drafts: readonly DraftLine[];
  round: number | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onQty: (id: string, delta: number) => void;
  onNote: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  if (drafts.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-bold tracking-wide text-amber-700 uppercase dark:text-amber-400">
        {round ? `Round ${round} · ` : ""}Not sent
      </p>
      {drafts.map((d) => {
        const on = selected === d.id;
        const toggle = () => onSelect(on ? null : d.id);
        return (
          <div key={d.id} onClick={toggleOnCard(toggle)} className={card(on)}>
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={toggle}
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
                  <span className="block text-sm text-amber-800 dark:text-amber-300">{d.note}</span>
                )}
              </button>
              <LinePrice grossMinor={d.unitPriceMinor * BigInt(d.qty)} discountMinor={0n} />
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
                    onClick={() => onQty(d.id, -1)}
                  >
                    <Minus />
                  </Button>
                  <span className="w-10 text-center text-2xl font-bold" aria-live="polite">
                    {d.qty}
                  </span>
                  <Button
                    size="touch"
                    variant="outline"
                    className="border-2"
                    aria-label="One more"
                    onClick={() => onQty(d.id, 1)}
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
                  onClick={() => onNote(d.id)}
                  className={`inline-flex size-10 items-center justify-center rounded-md border-2 ${
                    d.note ? "border-brand bg-brand text-primary-foreground" : "hover:border-brand"
                  }`}
                >
                  <StickyNote className="size-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${d.name}`}
                  title="Remove"
                  onClick={() => onRemove(d.id)}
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
  );
}

/** The parts of a split bill (FR-BIL-02, -03): print each, pay the open ones. */
export function SplitParts({
  parts,
  canPay,
  onPrint,
  onPay,
}: {
  parts: readonly SplitPartView[];
  canPay: boolean;
  onPrint: (billId: string) => void;
  onPay: (part: SplitPartView) => void;
}) {
  if (parts.length === 0) return null;
  return (
    <section className="border-t p-3" aria-label="Split bill">
      <p className="text-muted-foreground mb-2 text-xs font-bold tracking-wide uppercase">
        Split bill · {parts.filter((p) => p.status === "paid").length} of {parts.length} paid
      </p>
      <div className="grid gap-2">
        {parts.map((p) => (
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
                onClick={() => onPrint(p.billId)}
              >
                Print
              </Button>
              {p.status === "open" && canPay && (
                <Button size="touch" onClick={() => onPay(p)}>
                  Pay part {p.part}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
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
