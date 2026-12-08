import { describe, expect, it } from "vitest";
import {
  editDistance,
  formatRs,
  parsePriceMinor,
  planMenuImport,
  type ImportRow,
  type Lookup,
} from "./import";

const lookup: Lookup = {
  categories: [
    { name: "Rice & Kottu", defaultStation: "Kitchen" },
    { name: "Soups", defaultStation: "Kitchen" },
    { name: "Desserts", defaultStation: "Kitchen" },
    { name: "Drinks", defaultStation: "Bar" },
    { name: "Specials", defaultStation: null },
  ],
  stations: ["Kitchen", "Bar"],
  courses: ["Starter", "Main", "Dessert", "Drinks"],
  taxGroups: ["STD", "EXEMPT"],
  addonGroups: ["Size", "Extras"],
  existingItems: [
    {
      code: "KT01",
      name: "Chicken Kottu",
      category: "Rice & Kottu",
      priceMinor: 120_000n,
      station: "Kitchen",
      active: true,
    },
    {
      code: "KT02",
      name: "Egg Kottu",
      category: "Rice & Kottu",
      priceMinor: 105_000n,
      station: "Kitchen",
      active: true,
    },
    {
      code: "OLD1",
      name: "Old item",
      category: "Soups",
      priceMinor: 1n,
      station: null,
      active: true,
    },
    {
      code: "OLD2",
      name: "Inactive",
      category: "Soups",
      priceMinor: 1n,
      station: null,
      active: false,
    },
  ],
  defaultTaxGroup: "STD",
};
const options = { matchExisting: true, createCategories: true, deactivateMissing: false };
const row = (
  code: string,
  name: string,
  category: string,
  price: string,
  station = "Kitchen",
  extra: ImportRow = {},
): ImportRow => ({
  Code: code,
  Name: name,
  Category: category,
  Price: price,
  Station: station,
  ...extra,
});

describe("planMenuImport — the W16 rows", () => {
  const plan = planMenuImport(
    [
      row("KT05", "Dolphin Kottu", "Rice & Kottu", "1,750.00"),
      row("KT01", "Chicken Kottu", "Rice & Kottu", "1,250.00"),
      row("SP02", "Crab Soup", "Soups", "1,100.00"),
      row("DS07", "Caramel Pudding", "Desert", "550.00"),
      row("BR20", "Arrack Sour", "Drinks", "", "Bar"),
      row("KT02", "Egg Kottu", "Rice & Kottu", "1,050.00"),
      row("KT02", "Egg Kottu", "Rice & Kottu", "1,050.00"),
      row("JC09", "Woodapple Juice", "Drinks", "400.00", ""),
    ],
    lookup,
    options,
  );
  const by = (r: number) => plan.rows.find((x) => x.row === r)!;

  it("marks each row like W16", () => {
    expect(by(2)).toMatchObject({ status: "new", action: "create" });
    expect(by(3)).toMatchObject({ status: "update", messages: ["Price 1,200 → 1,250"] });
    expect(by(5)).toMatchObject({
      status: "error",
      messages: ['Unknown category "Desert" (did you mean Desserts?)'],
    });
    expect(by(6).messages).toEqual(["Price is missing"]);
    expect(by(7)).toMatchObject({ status: "unchanged", action: "update" });
    expect(by(8).messages).toEqual(["Code KT02 used twice in this file"]);
    expect(by(9)).toMatchObject({
      status: "warning",
      action: "create",
      messages: ["No station: will use the category default (Bar)"],
    });
    expect(by(9).item!.station).toBeNull();
  });

  it("summarises and only counts valid rows for import", () => {
    expect(plan.summary).toEqual({
      new: 3,
      updates: 1,
      unchanged: 1,
      warnings: 1,
      errors: 3,
      valid: 5,
    });
    expect(by(2).item).toMatchObject({
      priceMinor: 175_000n,
      taxGroup: "STD",
      availableIn: ["dine_in", "takeaway", "delivery", "qr"],
      active: true,
    });
  });
});

describe("planMenuImport — field rules", () => {
  const one = (r: ImportRow, opts = options) => planMenuImport([r], lookup, opts).rows[0]!;

  it("creates new categories only when allowed and not a likely typo", () => {
    expect(one(row("N1", "Thing", "Brunch", "100"))).toMatchObject({
      status: "warning",
      messages: ['New category "Brunch" will be created'],
    });
    expect(
      one(row("N1", "Thing", "Brunch", "100"), { ...options, createCategories: false }).messages,
    ).toEqual(['Unknown category "Brunch"']);
  });

  it("requires code, name, category, valid price and known references", () => {
    expect(one({}).messages).toEqual([
      "Code is missing",
      "Name is missing",
      "Price is missing",
      "Category is missing",
    ]);
    expect(
      one(
        row("X", "Y", "Soups", "12.345", "Grill", {
          Course: "Brunch",
          "Tax group": "LUX",
          "Add-on groups": "Size, Sauce",
          "Available in": "Dine-in, Drive-thru",
          Active: "maybe",
        }),
      ).messages,
    ).toEqual([
      'Price "12.345" is not a valid amount',
      'Unknown station "Grill"',
      'Unknown course "Brunch"',
      'Unknown tax group "LUX"',
      'Unknown add-on group "Sauce"',
      'Unknown "Available in" value "Drive-thru"',
      'Active must be Yes or No, not "maybe"',
    ]);
    expect(one(row("X", "Y", "Specials", "10", "")).messages).toEqual([
      "No station, and the category has no default station",
    ]);
  });

  it("parses optional fields", () => {
    const r = one(
      row("X1", "Thing", "soups", "Rs. 1,000.5", "bar", {
        "Ticket name": "THING",
        Course: "main",
        "Tax group": "exempt",
        "Add-on groups": "size, Extras",
        Description: "Nice",
        "Available in": "Takeaway, QR",
        Active: "No",
      }),
    );
    expect(r.item).toEqual({
      code: "X1",
      name: "Thing",
      ticketName: "THING",
      category: "Soups",
      newCategory: false,
      priceMinor: 100_050n,
      station: "Bar",
      course: "Main",
      taxGroup: "EXEMPT",
      addonGroups: ["Size", "Extras"],
      description: "Nice",
      availableIn: ["takeaway", "qr"],
      active: false,
    });
  });

  it("describes every change on an update and refuses updates when matching is off", () => {
    const r = one(row("KT01", "Chicken Kottu Large", "Soups", "1200", "Bar", { Active: "no" }));
    expect(r.messages).toEqual([
      'Name "Chicken Kottu" → "Chicken Kottu Large"',
      "Category Rice & Kottu → Soups",
      "Station Kitchen → Bar",
      "Deactivated",
    ]);
    const old = one(row("OLD1", "Old item", "Soups", "0.01", "Bar"));
    expect(old.messages).toEqual(["Station default → Bar"]);
    const inactive = one(row("OLD2", "Inactive", "Soups", "0.01", "", { Active: "yes" }));
    expect(inactive.messages).toEqual([
      "Reactivated",
      "No station: will use the category default (Kitchen)",
    ]);
    expect(inactive.status).toBe("warning");
    expect(
      one(row("KT01", "A", "Soups", "1"), { ...options, matchExisting: false }).messages,
    ).toContain("Code KT01 already exists (matching is off)");
  });

  it("matches codes case-insensitively and keeps the stored spelling (review M1 #3)", () => {
    const r = one(row("kt01", "Chicken Kottu", "Rice & Kottu", "1250"));
    expect(r.action).toBe("update");
    expect(r.item!.code).toBe("KT01");
  });

  it("lists active items missing from the file for deactivation when asked", () => {
    const plan = planMenuImport([row("KT01", "Chicken Kottu", "Rice & Kottu", "1200")], lookup, {
      ...options,
      deactivateMissing: true,
    });
    expect(plan.toDeactivate).toEqual(["KT02", "OLD1"]);
  });
});

describe("helpers", () => {
  it("prices and distances", () => {
    expect(parsePriceMinor("1,750.00")).toBe(175_000n);
    expect(parsePriceMinor("-5")).toBeNull();
    expect(parsePriceMinor("12,50")).toBeNull();
    expect(parsePriceMinor("1,2500")).toBeNull();
    expect(parsePriceMinor("12,500")).toBe(1_250_000n);
    expect(parsePriceMinor("abc")).toBeNull();
    expect(formatRs(120_000n)).toBe("1,200");
    expect(formatRs(100_050n)).toBe("1,000.50");
    expect(editDistance("desert", "desserts")).toBe(2);
    expect(editDistance("", "abc")).toBe(3);
  });
});
