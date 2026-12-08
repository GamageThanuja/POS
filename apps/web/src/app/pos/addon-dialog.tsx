"use client";

import type { MenuAddonGroup, MenuItem } from "@pos/contracts/pos";
import { validateAddons } from "@pos/core/order";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState } from "react";
import { rs } from "@/lib/format";

/** W6 left · add-ons for an item: required groups first, min/max enforced (FR-ORD-04). */
export function AddonDialog({
  item,
  groups,
  basePriceMinor,
  onAdd,
  onClose,
}: {
  item: MenuItem;
  groups: MenuAddonGroup[];
  basePriceMinor: bigint;
  onAdd: (optionIds: string[], names: string[]) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const rules = groups.map((g) => ({
    ...g,
    options: g.options.map((o) => ({ ...o, priceMinor: BigInt(o.priceMinor), active: true })),
  }));
  const check = validateAddons(rules, chosen);
  const extra = check.ok ? check.value.extraMinor : 0n;

  const toggle = (g: MenuAddonGroup, optionId: string) => {
    setChosen((prev) => {
      if (prev.includes(optionId)) return prev.filter((x) => x !== optionId);
      const inGroup = g.options.map((o) => o.id);
      // A single-choice group swaps its choice instead of refusing the tap.
      if (g.maxChoices === 1) return [...prev.filter((x) => !inGroup.includes(x)), optionId];
      if (prev.filter((x) => inGroup.includes(x)).length >= g.maxChoices) return prev;
      return [...prev, optionId];
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl" aria-describedby="addon-help">
        <DialogTitle className="text-2xl font-bold">{item.name}</DialogTitle>
        <DialogDescription id="addon-help" className="text-muted-foreground">
          Choose the add-ons. Required groups are marked.
        </DialogDescription>
        <div className="mt-4 flex flex-col gap-5">
          {groups.map((g) => (
            <fieldset key={g.id}>
              <legend className="text-base font-bold">
                {g.name}{" "}
                <span className="text-muted-foreground text-sm font-normal">
                  {g.required ? "Required" : "Optional"}
                  {g.maxChoices > 1 ? ` · up to ${g.maxChoices}` : ""}
                </span>
              </legend>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {g.options.map((o) => {
                  const on = chosen.includes(o.id);
                  return (
                    <button
                      key={o.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(g, o.id)}
                      className={`min-h-14 rounded-lg border-2 px-3 py-2 text-left text-base font-semibold ${
                        on ? "border-blue-700 bg-blue-50 dark:bg-blue-950" : "bg-background"
                      }`}
                    >
                      {o.name}
                      {BigInt(o.priceMinor) > 0n && (
                        <span className="text-muted-foreground block text-sm font-normal">
                          + {rs(o.priceMinor)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <p role="status" className="text-destructive mt-4 min-h-6 font-medium">
          {!check.ok && check.error.code === "TOO_FEW" ? `Choose ${check.error.groupName}` : null}
        </p>
        <div className="mt-2 grid grid-cols-[1fr_2fr] gap-3">
          <Button variant="secondary" size="touch" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="touch"
            disabled={!check.ok}
            onClick={() => {
              if (!check.ok) return;
              onAdd(
                check.value.addons.map((a) => a.optionId),
                check.value.addons.map((a) => a.name),
              );
            }}
          >
            Add · {rs(basePriceMinor + extra)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
