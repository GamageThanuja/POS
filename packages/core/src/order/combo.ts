import { err, ok, type Result } from "../result";

/**
 * Combo menus (FR-ORD-05): a combo item has a fixed price and choice groups
 * (Main, Drink, Dessert…); each choice is a real item, so it goes to its own
 * station, and may carry an extra charge added to the combo line.
 */

export interface ComboChoiceRule {
  itemId: string;
  extraMinor: bigint;
}

export interface ComboGroupRule {
  id: string;
  name: string;
  minChoices: number;
  maxChoices: number;
  choices: readonly ComboChoiceRule[];
}

export interface ComboComponent {
  itemId: string;
  groupName: string;
  extraMinor: bigint;
}

export type ComboError =
  | { code: "NO_GROUPS" }
  | { code: "UNKNOWN_CHOICE"; itemId: string }
  | { code: "DUPLICATE_CHOICE"; itemId: string }
  | { code: "TOO_FEW"; groupName: string; min: number }
  | { code: "TOO_MANY"; groupName: string; max: number };

/** Checks the chosen items against the combo's groups; components come back in group order. */
export function validateCombo(
  groups: readonly ComboGroupRule[],
  chosenItemIds: readonly string[],
): Result<{ components: ComboComponent[]; extraMinor: bigint }, ComboError> {
  if (groups.length === 0) return err({ code: "NO_GROUPS" });
  const seen = new Set<string>();
  for (const id of chosenItemIds) {
    if (seen.has(id)) return err({ code: "DUPLICATE_CHOICE", itemId: id });
    seen.add(id);
    if (!groups.some((g) => g.choices.some((c) => c.itemId === id)))
      return err({ code: "UNKNOWN_CHOICE", itemId: id });
  }
  const components: ComboComponent[] = [];
  for (const g of groups) {
    const chosen = g.choices.filter((c) => seen.has(c.itemId));
    if (chosen.length < g.minChoices)
      return err({ code: "TOO_FEW", groupName: g.name, min: g.minChoices });
    if (chosen.length > g.maxChoices)
      return err({ code: "TOO_MANY", groupName: g.name, max: g.maxChoices });
    for (const c of chosen)
      components.push({ itemId: c.itemId, groupName: g.name, extraMinor: c.extraMinor });
  }
  const extraMinor = components.reduce((sum, c) => sum + c.extraMinor, 0n);
  return ok({ components, extraMinor });
}
