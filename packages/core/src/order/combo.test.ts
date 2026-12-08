import { describe, expect, it } from "vitest";
import { validateCombo, type ComboGroupRule } from "./combo";

const groups: ComboGroupRule[] = [
  {
    id: "main",
    name: "Main",
    minChoices: 1,
    maxChoices: 1,
    choices: [
      { itemId: "rc-chicken", extraMinor: 0n },
      { itemId: "rc-fish", extraMinor: 10_000n },
    ],
  },
  {
    id: "drink",
    name: "Drink",
    minChoices: 1,
    maxChoices: 1,
    choices: [
      { itemId: "lime", extraMinor: 0n },
      { itemId: "coke", extraMinor: 5_000n },
    ],
  },
  {
    id: "dessert",
    name: "Dessert",
    minChoices: 0,
    maxChoices: 2,
    choices: [
      { itemId: "watalappan", extraMinor: 0n },
      { itemId: "pudding", extraMinor: 0n },
    ],
  },
];

describe("validateCombo (FR-ORD-05)", () => {
  it("returns the components in group order with the extra charges", () => {
    const r = validateCombo(groups, ["coke", "rc-fish"]);
    expect(r).toEqual({
      ok: true,
      value: {
        components: [
          { itemId: "rc-fish", groupName: "Main", extraMinor: 10_000n },
          { itemId: "coke", groupName: "Drink", extraMinor: 5_000n },
        ],
        extraMinor: 15_000n,
      },
    });
  });

  it("allows an optional group to stay empty and several choices up to its maximum", () => {
    const r = validateCombo(groups, ["rc-chicken", "lime", "watalappan", "pudding"]);
    expect(r.ok && r.value.components.map((c) => c.itemId)).toEqual([
      "rc-chicken",
      "lime",
      "watalappan",
      "pudding",
    ]);
  });

  it("refuses a choice that is not in the combo", () => {
    expect(validateCombo(groups, ["rc-chicken", "lime", "beer"])).toEqual({
      ok: false,
      error: { code: "UNKNOWN_CHOICE", itemId: "beer" },
    });
  });

  it("refuses the same choice twice", () => {
    expect(validateCombo(groups, ["rc-chicken", "rc-chicken", "lime"])).toEqual({
      ok: false,
      error: { code: "DUPLICATE_CHOICE", itemId: "rc-chicken" },
    });
  });

  it("needs each group's minimum and respects its maximum", () => {
    expect(validateCombo(groups, ["lime"])).toEqual({
      ok: false,
      error: { code: "TOO_FEW", groupName: "Main", min: 1 },
    });
    expect(validateCombo(groups, ["rc-chicken", "rc-fish", "lime"])).toEqual({
      ok: false,
      error: { code: "TOO_MANY", groupName: "Main", max: 1 },
    });
  });

  it("refuses a combo with no groups at all", () => {
    expect(validateCombo([], [])).toEqual({ ok: false, error: { code: "NO_GROUPS" } });
  });
});
