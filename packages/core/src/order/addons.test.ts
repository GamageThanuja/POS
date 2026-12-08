import { describe, expect, it } from "vitest";
import { unitPrice, validateAddons, type AddonGroupRule } from "./addons";

const spice: AddonGroupRule = {
  id: "g-spice",
  name: "Spice level",
  required: true,
  minChoices: 1,
  maxChoices: 1,
  options: [
    { id: "mild", name: "Mild", priceMinor: 0n, active: true },
    { id: "hot", name: "Hot", priceMinor: 0n, active: true },
    { id: "retired", name: "Volcano", priceMinor: 0n, active: false },
  ],
};
const extras: AddonGroupRule = {
  id: "g-extras",
  name: "Extras",
  required: false,
  minChoices: 0,
  maxChoices: 2,
  options: [
    { id: "egg", name: "Egg", priceMinor: 15_000n, active: true },
    { id: "cheese", name: "Cheese", priceMinor: 25_000n, active: true },
    { id: "chicken", name: "Chicken", priceMinor: 40_000n, active: true },
  ],
};

describe("validateAddons (FR-ORD-04)", () => {
  it("accepts a valid choice and totals the add-on prices in group order", () => {
    const r = validateAddons([spice, extras], ["cheese", "hot", "egg"]);
    expect(r).toEqual({
      ok: true,
      value: {
        addons: [
          { optionId: "hot", groupName: "Spice level", name: "Hot", priceMinor: 0n },
          { optionId: "egg", groupName: "Extras", name: "Egg", priceMinor: 15_000n },
          { optionId: "cheese", groupName: "Extras", name: "Cheese", priceMinor: 25_000n },
        ],
        extraMinor: 40_000n,
      },
    });
  });

  it("an item without groups takes no add-ons", () => {
    expect(validateAddons([], [])).toEqual({ ok: true, value: { addons: [], extraMinor: 0n } });
    expect(validateAddons([], ["egg"])).toEqual({
      ok: false,
      error: { code: "UNKNOWN_OPTION", optionId: "egg" },
    });
  });

  it("refuses a missing required choice", () => {
    expect(validateAddons([spice, extras], ["egg"])).toEqual({
      ok: false,
      error: { code: "TOO_FEW", groupId: "g-spice", groupName: "Spice level", min: 1 },
    });
  });

  it("an optional group with a minimum only applies once something is chosen in it", () => {
    const sides: AddonGroupRule = { ...extras, id: "g-sides", name: "Sides", minChoices: 2 };
    expect(validateAddons([sides], []).ok).toBe(true);
    expect(validateAddons([sides], ["egg"])).toEqual({
      ok: false,
      error: { code: "TOO_FEW", groupId: "g-sides", groupName: "Sides", min: 2 },
    });
    expect(validateAddons([sides], ["egg", "cheese"]).ok).toBe(true);
  });

  it("refuses too many choices in a group", () => {
    expect(validateAddons([spice, extras], ["mild", "egg", "cheese", "chicken"])).toEqual({
      ok: false,
      error: { code: "TOO_MANY", groupId: "g-extras", groupName: "Extras", max: 2 },
    });
    expect(validateAddons([spice], ["mild", "hot"])).toEqual({
      ok: false,
      error: { code: "TOO_MANY", groupId: "g-spice", groupName: "Spice level", max: 1 },
    });
  });

  it("refuses unknown, inactive and repeated options", () => {
    expect(validateAddons([spice], ["mild", "nope"])).toEqual({
      ok: false,
      error: { code: "UNKNOWN_OPTION", optionId: "nope" },
    });
    expect(validateAddons([spice], ["retired"])).toEqual({
      ok: false,
      error: { code: "UNKNOWN_OPTION", optionId: "retired" },
    });
    expect(validateAddons([spice], ["mild", "mild"])).toEqual({
      ok: false,
      error: { code: "DUPLICATE_OPTION", optionId: "mild" },
    });
  });
});

describe("unitPrice", () => {
  it("adds the add-ons to the item price", () => {
    expect(unitPrice(150_000n, 40_000n)).toBe(190_000n);
  });

  it("refuses negative amounts", () => {
    expect(() => unitPrice(-1n, 0n)).toThrow(RangeError);
    expect(() => unitPrice(0n, -1n)).toThrow(RangeError);
  });
});
