import { err, ok, type Result } from "../result";

/**
 * Add-on (modifier) rules for an order line (FR-ORD-04, FR-ADM-04). The
 * server checks the chosen options against the item's groups before a line is
 * saved; the order screen uses the same rules to enable "Add".
 */

export interface AddonOptionRule {
  id: string;
  name: string;
  priceMinor: bigint;
  active: boolean;
}

export interface AddonGroupRule {
  id: string;
  name: string;
  required: boolean;
  minChoices: number;
  maxChoices: number;
  options: readonly AddonOptionRule[];
}

export interface ChosenAddon {
  optionId: string;
  groupName: string;
  name: string;
  priceMinor: bigint;
}

export type AddonError =
  | { code: "UNKNOWN_OPTION"; optionId: string }
  | { code: "DUPLICATE_OPTION"; optionId: string }
  | { code: "TOO_FEW"; groupId: string; groupName: string; min: number }
  | { code: "TOO_MANY"; groupId: string; groupName: string; max: number };

/**
 * Checks the chosen option ids against the item's groups. A required group
 * needs at least its minimum; an optional group's minimum applies only once
 * something is chosen in it. Returns the add-ons in group order.
 */
export function validateAddons(
  groups: readonly AddonGroupRule[],
  selectedOptionIds: readonly string[],
): Result<{ addons: ChosenAddon[]; extraMinor: bigint }, AddonError> {
  const seen = new Set<string>();
  for (const id of selectedOptionIds) {
    if (seen.has(id)) return err({ code: "DUPLICATE_OPTION", optionId: id });
    seen.add(id);
    const known = groups.some((g) => g.options.some((o) => o.id === id && o.active));
    if (!known) return err({ code: "UNKNOWN_OPTION", optionId: id });
  }

  const addons: ChosenAddon[] = [];
  for (const g of groups) {
    const chosen = g.options.filter((o) => seen.has(o.id));
    const min = g.required ? Math.max(g.minChoices, 1) : chosen.length > 0 ? g.minChoices : 0;
    if (chosen.length < min) return err({ code: "TOO_FEW", groupId: g.id, groupName: g.name, min });
    if (chosen.length > g.maxChoices)
      return err({ code: "TOO_MANY", groupId: g.id, groupName: g.name, max: g.maxChoices });
    for (const o of chosen)
      addons.push({ optionId: o.id, groupName: g.name, name: o.name, priceMinor: o.priceMinor });
  }
  const extraMinor = addons.reduce((sum, a) => sum + a.priceMinor, 0n);
  return ok({ addons, extraMinor });
}

/** Unit price of a line: item price plus its add-ons (stored on order_lines.unit_price_minor). */
export function unitPrice(basePriceMinor: bigint, addonsMinor: bigint): bigint {
  if (basePriceMinor < 0n || addonsMinor < 0n) throw new RangeError("Prices cannot be negative");
  return basePriceMinor + addonsMinor;
}
