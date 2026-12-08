import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sumMinor } from "../math/minor";
import { fixtureLine, seedConfig, w5Lines } from "./fixtures";
import { computeTotals, type TotalsInput } from "./totals";

const line = fixtureLine;

describe("computeTotals — W5 fixture (owner-approved seed rates)", () => {
  const r = computeTotals({ orderType: "dine_in", lines: w5Lines, config: seedConfig });

  it("subtotal 8,900.00 → service charge 890.00 → VAT 1,762.20 → total 11,552.00", () => {
    expect(r.subtotalMinor).toBe(890_000n);
    expect(r.discountMinor).toBe(0n);
    expect(r.netMinor).toBe(890_000n);
    expect(r.serviceChargeMinor).toBe(89_000n);
    expect(r.taxes).toEqual([
      {
        id: "vat",
        name: "VAT",
        ratePercent: "18",
        inclusive: false,
        baseMinor: 979_000n,
        amountMinor: 176_220n,
      },
    ]);
    expect(r.roundingMinor).toBe(-20n);
    expect(r.totalMinor).toBe(1_155_200n);
  });

  it("line shares add up to every bill amount", () => {
    expect(sumMinor(r.lines.map((l) => l.grossMinor))).toBe(r.subtotalMinor);
    expect(sumMinor(r.lines.map((l) => l.serviceChargeMinor))).toBe(r.serviceChargeMinor);
    expect(sumMinor(r.lines.map((l) => l.taxMinor.vat ?? 0n))).toBe(176_220n);
  });
});

describe("computeTotals — discounts", () => {
  it("W5b: 10% whole-bill discount; service charge and tax recalculated after it", () => {
    const r = computeTotals({
      orderType: "dine_in",
      lines: w5Lines,
      billDiscount: { kind: "percent", percent: "10" },
      config: seedConfig,
    });
    expect(r.billDiscountMinor).toBe(89_000n);
    expect(r.netMinor).toBe(801_000n);
    expect(r.serviceChargeMinor).toBe(80_100n);
    expect(r.taxes[0]!.amountMinor).toBe(158_598n); // 18% of 8,811.00
    expect(r.totalMinor).toBe(1_039_700n); // 10,396.98 → 10,397.00
    expect(sumMinor(r.lines.map((l) => l.billDiscountMinor))).toBe(89_000n);
  });

  it("line discounts by percent and by amount, capped at the line (FR-PRM-10)", () => {
    const r = computeTotals({
      orderType: "takeaway",
      lines: [
        line("a", 1, 1000, { discount: { kind: "percent", percent: "12.5" } }),
        line("b", 1, 500, { discount: { kind: "amount", amountMinor: 99_999_00n } }),
      ],
      billDiscount: { kind: "amount", amountMinor: 1_000_000n },
      config: seedConfig,
    });
    expect(r.lines.map((l) => l.lineDiscountMinor)).toEqual([12_500n, 50_000n]);
    expect(r.billDiscountMinor).toBe(87_500n); // capped at what is left
    expect(r.netMinor).toBe(0n);
    expect(r.totalMinor).toBe(0n);
  });

  it("rejects discounts outside 0–100% or negative", () => {
    const base: TotalsInput = {
      orderType: "takeaway",
      lines: [line("a", 1, 100)],
      config: seedConfig,
    };
    expect(() =>
      computeTotals({ ...base, billDiscount: { kind: "percent", percent: "101" } }),
    ).toThrow(/between 0 and 100/);
    expect(() =>
      computeTotals({ ...base, billDiscount: { kind: "percent", percent: "-1" } }),
    ).toThrow(/between 0 and 100/);
    expect(() =>
      computeTotals({ ...base, billDiscount: { kind: "amount", amountMinor: -1n } }),
    ).toThrow(/negative/);
  });
});

describe("computeTotals — order types, delivery and rounding", () => {
  it("no service charge on takeaway by default", () => {
    const r = computeTotals({ orderType: "takeaway", lines: w5Lines, config: seedConfig });
    expect(r.serviceChargeMinor).toBe(0n);
    expect(r.taxes[0]!.amountMinor).toBe(160_200n);
    expect(r.totalMinor).toBe(1_050_200n);
  });

  it("delivery charge is added after tax, untaxed (FR-ORD-14)", () => {
    const r = computeTotals({
      orderType: "delivery",
      lines: [line("a", 1, 1000)],
      deliveryChargeMinor: 25_000n,
      config: seedConfig,
    });
    expect(r.taxes[0]!.amountMinor).toBe(18_000n);
    expect(r.deliveryChargeMinor).toBe(25_000n);
    expect(r.totalMinor).toBe(143_000n);
  });

  it("an increment of 1 means no rounding", () => {
    const r = computeTotals({
      orderType: "dine_in",
      lines: w5Lines,
      config: { ...seedConfig, roundingIncrementMinor: 1n },
    });
    expect(r.roundingMinor).toBe(0n);
    expect(r.totalMinor).toBe(1_155_220n);
  });

  it("part quantities round the line half up", () => {
    const r = computeTotals({
      orderType: "takeaway",
      lines: [{ id: "x", qtyMilli: 333n, unitPriceMinor: 100n, taxGroupId: "NONE" }],
      config: seedConfig,
    });
    expect(r.subtotalMinor).toBe(33n);
    expect(r.taxes[0]!.amountMinor).toBe(0n);
    expect(r.lines[0]!.taxMinor).toEqual({});
  });

  it("an empty order totals zero", () => {
    const r = computeTotals({ orderType: "dine_in", lines: [], config: seedConfig });
    expect(r.totalMinor).toBe(0n);
    expect(r.lines).toEqual([]);
  });

  it("no service charge or taxes configured", () => {
    const r = computeTotals({
      orderType: "dine_in",
      lines: [line("a", 1, 100)],
      config: { serviceCharge: null, taxes: [], roundingIncrementMinor: 100n },
    });
    expect(r.totalMinor).toBe(10_000n);
  });

  it("validates inputs", () => {
    const base = { orderType: "dine_in" as const, config: seedConfig };
    expect(() => computeTotals({ ...base, lines: [line("a", 0, 1)] })).toThrow(/quantity/);
    expect(() => computeTotals({ ...base, lines: [line("a", 1, -1)] })).toThrow(/price/);
    expect(() =>
      computeTotals({ ...base, lines: [], config: { ...seedConfig, roundingIncrementMinor: 0n } }),
    ).toThrow(/increment/);
    expect(() => computeTotals({ ...base, lines: [], deliveryChargeMinor: -1n })).toThrow(
      /Delivery/,
    );
    expect(() =>
      computeTotals({
        ...base,
        lines: [],
        config: { ...seedConfig, serviceCharge: { ratePercent: "150", orderTypes: ["dine_in"] } },
      }),
    ).toThrow(/Service charge/);
  });
});

describe("computeTotals — tax groups and inclusive taxes", () => {
  it("extracts an inclusive tax from the price instead of adding it", () => {
    const r = computeTotals({
      orderType: "takeaway",
      lines: [line("a", 1, 1180)],
      config: {
        serviceCharge: null,
        taxes: [{ id: "t", name: "VAT", ratePercent: "18", inclusive: true, taxGroupIds: ["STD"] }],
        roundingIncrementMinor: 1n,
      },
    });
    expect(r.inclusiveTaxMinor).toBe(18_000n);
    expect(r.exclusiveTaxMinor).toBe(0n);
    expect(r.totalMinor).toBe(118_000n);
  });

  it("taxes only the lines in their groups; two inclusive taxes share one extraction", () => {
    const r = computeTotals({
      orderType: "dine_in",
      lines: [line("food", 1, 1000), line("water", 1, 100, { taxGroupId: "EXEMPT" })],
      config: {
        serviceCharge: { ratePercent: "10", orderTypes: ["dine_in"] },
        taxes: [
          { id: "a", name: "A", ratePercent: "10", inclusive: true, taxGroupIds: ["STD"] },
          { id: "b", name: "B", ratePercent: "10", inclusive: true, taxGroupIds: ["STD"] },
        ],
        roundingIncrementMinor: 1n,
      },
    });
    // Food base 1,100.00 incl. SC share → each tax = 1,100 × 0.1 / 1.2 = 91.67
    expect(r.taxes.map((t) => t.amountMinor)).toEqual([9_167n, 9_167n]);
    expect(r.taxes[0]!.baseMinor).toBe(110_000n);
    expect(r.lines[1]!.taxMinor).toEqual({});
    expect(r.totalMinor).toBe(121_000n);
  });
});

describe("computeTotals — invariants (property)", () => {
  const arbLine = fc.record({
    qty: fc.integer({ min: 1, max: 20_000 }),
    price: fc.integer({ min: 0, max: 5_000_000 }),
    group: fc.constantFrom("STD", "EXEMPT"),
    disc: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
  });

  it("total = net + SC + exclusive tax + delivery + rounding and line shares are exact", () => {
    fc.assert(
      fc.property(
        fc.array(arbLine, { maxLength: 15 }),
        fc.constantFrom("dine_in", "takeaway", "delivery") as fc.Arbitrary<
          "dine_in" | "takeaway" | "delivery"
        >,
        fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
        fc.integer({ min: 0, max: 100_000 }),
        (ls, orderType, billPct, delivery) => {
          const r = computeTotals({
            orderType,
            lines: ls.map((l, i) => ({
              id: String(i),
              qtyMilli: BigInt(l.qty),
              unitPriceMinor: BigInt(l.price),
              taxGroupId: l.group,
              discount: l.disc === null ? null : { kind: "percent", percent: String(l.disc) },
            })),
            billDiscount: billPct === null ? null : { kind: "percent", percent: String(billPct) },
            deliveryChargeMinor: BigInt(delivery),
            config: seedConfig,
          });
          expect(r.totalMinor).toBe(
            r.netMinor +
              r.serviceChargeMinor +
              r.exclusiveTaxMinor +
              r.deliveryChargeMinor +
              r.roundingMinor,
          );
          expect(r.totalMinor % 100n).toBe(0n);
          expect(r.roundingMinor > -50n && r.roundingMinor <= 50n).toBe(true);
          expect(r.netMinor >= 0n).toBe(true);
          expect(sumMinor(r.lines.map((l) => l.netMinor))).toBe(r.netMinor);
          expect(sumMinor(r.lines.map((l) => l.serviceChargeMinor))).toBe(r.serviceChargeMinor);
          expect(sumMinor(r.lines.map((l) => l.taxMinor.vat ?? 0n))).toBe(r.taxes[0]!.amountMinor);
        },
      ),
    );
  });
});
