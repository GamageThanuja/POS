"use client";

import type { OrderView } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { rs } from "@/lib/format";

export type SplitRequest =
  | { mode: "equal"; parts: number }
  | {
      mode: "items";
      parts: number;
      assignments: { lineId: string; part: number; quantity: string }[];
    };

/**
 * W10 split bill (FR-BIL-02, -03): by items (tap a part to move one more of a
 * line into it) or equally between N guests. The server works out every amount.
 */
export function SplitDialog({
  order,
  onSplit,
  onClose,
}: {
  order: OrderView;
  onSplit: (r: SplitRequest) => void;
  onClose: () => void;
}) {
  const lines = order.lines.filter((l) => l.status !== "voided" && !l.parentLineId);
  const [mode, setMode] = useState<"items" | "equal">("items");
  const [parts, setParts] = useState(2);
  // Whole units per line and part; a line with a fractional quantity moves whole.
  const units = (q: string) => (Number.isInteger(Number(q)) ? Number(q) : 1);
  const [assigned, setAssigned] = useState<Record<string, number[]>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, [units(l.quantity)]])),
  );

  const counts = (id: string) => {
    const a = assigned[id] ?? [];
    return Array.from({ length: parts }, (_, i) => a[i] ?? 0);
  };
  /** One more of the line into `part`, taken from the first other part that has some. */
  const move = (id: string, part: number) =>
    setAssigned((prev) => {
      const next = counts(id);
      const from = next.findIndex((n, i) => i !== part && n > 0);
      if (from < 0) return prev;
      next[from]! -= 1;
      next[part]! += 1;
      return { ...prev, [id]: next };
    });
  const partUsed = Array.from({ length: parts }, (_, i) => lines.some((l) => counts(l.id)[i]! > 0));
  const ready = mode === "equal" || partUsed.every(Boolean);

  const submit = () => {
    if (mode === "equal") return onSplit({ mode, parts });
    const assignments = lines.flatMap((l) => {
      const whole = !Number.isInteger(Number(l.quantity));
      return counts(l.id).flatMap((n, part) =>
        n > 0 ? [{ lineId: l.id, part, quantity: whole ? l.quantity : String(n) }] : [],
      );
    });
    onSplit({ mode, parts, assignments });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl" aria-describedby="split-help">
        <DialogTitle className="text-2xl font-bold">Split bill · Order {order.number}</DialogTitle>
        <DialogDescription id="split-help" className="text-muted-foreground">
          Total Rs. {rs(order.totals.totalMinor)}. Each part is paid on its own.
        </DialogDescription>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {(["items", "equal"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`min-h-12 rounded-lg border-2 px-4 font-bold ${mode === m ? "border-brand bg-brand-soft" : ""}`}
            >
              {m === "items" ? "By items" : "Equally"}
            </button>
          ))}
          <span className="ml-auto font-semibold">Parts</span>
          <Button
            variant="outline"
            size="touch"
            aria-label="One part less"
            onClick={() => setParts((p) => Math.max(2, p - 1))}
          >
            <Minus />
          </Button>
          <span className="w-8 text-center text-2xl font-bold" aria-live="polite">
            {parts}
          </span>
          <Button
            variant="outline"
            size="touch"
            aria-label="One part more"
            onClick={() => setParts((p) => Math.min(mode === "equal" ? 20 : 8, p + 1))}
          >
            <Plus />
          </Button>
        </div>

        {mode === "equal" ? (
          <p className="mt-4 text-lg">
            About Rs. {rs((BigInt(order.totals.totalMinor) / BigInt(parts) / 100n) * 100n)} each;
            the last part takes the rest.
          </p>
        ) : (
          <div className="mt-4 max-h-[50vh] overflow-y-auto">
            <table className="w-full">
              <thead>
                <tr className="text-muted-foreground text-left text-sm">
                  <th className="py-1">Item</th>
                  {Array.from({ length: parts }, (_, i) => (
                    <th key={i} className="text-center">
                      Part {i + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className="border-t">
                    <td className="py-2 pr-2">
                      {l.quantity} × {l.name}
                      <span className="text-muted-foreground block text-sm">
                        {rs(l.grossMinor)}
                      </span>
                    </td>
                    {counts(l.id).map((n, part) => (
                      <td key={part} className="text-center">
                        <button
                          type="button"
                          aria-label={`${l.name} to part ${part + 1}`}
                          onClick={() => move(l.id, part)}
                          className={`min-h-12 min-w-14 rounded-lg border-2 text-lg font-bold ${n > 0 ? "border-brand bg-brand-soft" : ""}`}
                        >
                          {n}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-muted-foreground mt-2 text-sm">
              Tap a part to move one more of that item into it.
            </p>
          </div>
        )}
        <p role="status" className="text-destructive min-h-6 font-medium">
          {!ready ? "Every part needs at least one item." : null}
        </p>
        <div className="grid grid-cols-[1fr_2fr] gap-3">
          <Button variant="secondary" size="touch" onClick={onClose}>
            Cancel
          </Button>
          <Button size="touch" disabled={!ready} onClick={submit}>
            Split into {parts}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
