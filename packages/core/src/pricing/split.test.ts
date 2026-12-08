import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sumMinor } from "../math/minor";
import { fixtureLine, seedConfig, w5Lines } from "./fixtures";
import { itemShares, seatShares, splitBill, splitEqually, type SplitPart } from "./split";
import { computeTotals, type TotalsResult } from "./totals";

const w5 = computeTotals({ orderType: "dine_in", lines: w5Lines, config: seedConfig });

function expectExact(bill: TotalsResult, parts: SplitPart[]) {
  expect(sumMinor(parts.map((p) => p.totalMinor))).toBe(bill.totalMinor);
  expect(sumMinor(parts.map((p) => p.subtotalMinor))).toBe(bill.subtotalMinor);
  expect(sumMinor(parts.map((p) => p.discountMinor))).toBe(bill.discountMinor);
  expect(sumMinor(parts.map((p) => p.netMinor))).toBe(bill.netMinor);
  expect(sumMinor(parts.map((p) => p.serviceChargeMinor))).toBe(bill.serviceChargeMinor);
  expect(sumMinor(parts.map((p) => p.exclusiveTaxMinor))).toBe(bill.exclusiveTaxMinor);
  expect(sumMinor(parts.map((p) => p.deliveryChargeMinor))).toBe(bill.deliveryChargeMinor);
  expect(sumMinor(parts.map((p) => p.roundingMinor))).toBe(bill.roundingMinor);
  for (const t of bill.taxes) {
    expect(sumMinor(parts.map((p) => p.taxMinor[t.id] ?? 0n))).toBe(t.amountMinor);
  }
  for (const p of parts) {
    // Every part must satisfy the bills/bill_lines CHECK constraints (net = gross − discount).
    expect(p.netMinor).toBe(p.subtotalMinor - p.discountMinor);
    for (const l of p.lines) {
      expect(l.netMinor).toBe(l.grossMinor - l.lineDiscountMinor - l.billDiscountMinor);
    }
    expect(p.totalMinor).toBe(
      p.netMinor +
        p.serviceChargeMinor +
        p.exclusiveTaxMinor +
        p.deliveryChargeMinor +
        p.roundingMinor,
    );
  }
}

describe("splitBill by items (FR-BIL-02, W10)", () => {
  it("moves whole lines and part quantities into separate bills that add up exactly", () => {
    const shares = itemShares(
      w5Lines.map((l) => ({ id: l.id, qtyMilli: l.qtyMilli })),
      [
        { lineId: "kottu", part: 0, qtyMilli: 1000n },
        { lineId: "kottu", part: 1, qtyMilli: 1000n },
        { lineId: "prawns", part: 0, qtyMilli: 1000n },
        { lineId: "lime", part: 0, qtyMilli: 2000n },
        { lineId: "lime", part: 1, qtyMilli: 1000n },
        { lineId: "lager", part: 1, qtyMilli: 2000n },
        { lineId: "watalappan", part: 1, qtyMilli: 1000n },
      ],
    );
    const parts = splitBill(w5, shares, 2, 100n);
    expectExact(w5, parts);
    expect(parts.map((p) => p.subtotalMinor)).toEqual([460_000n, 430_000n]);
    // 4,600 + 460 + 910.80 = 5,970.80 → 5,971; 4,300 + 430 + 851.40 = 5,581.40 → 5,581
    expect(parts.map((p) => p.totalMinor)).toEqual([597_100n, 558_100n]);
    expect(parts.every((p) => p.totalMinor % 100n === 0n)).toBe(true);
  });

  it("rejects incomplete or invalid assignments", () => {
    const lines = [{ id: "a", qtyMilli: 2000n }];
    expect(() => itemShares(lines, [{ lineId: "a", part: 0, qtyMilli: 1000n }])).toThrow(
      /1000 of 2000/,
    );
    const bill = computeTotals({
      orderType: "takeaway",
      lines: [fixtureLine("a", 1, 100)],
      config: seedConfig,
    });
    expect(() => splitBill(bill, [], 1, 100n)).toThrow(/not assigned/);
    expect(() => splitBill(bill, [{ lineId: "zz", part: 0, weight: 1n }], 1, 100n)).toThrow(
      /Unknown/,
    );
    expect(() => splitBill(bill, [{ lineId: "a", part: 2, weight: 1n }], 2, 100n)).toThrow(/range/);
    expect(() => splitBill(bill, [{ lineId: "a", part: 0, weight: 0n }], 1, 100n)).toThrow(
      /positive/,
    );
    expect(() => splitBill(bill, [], 0, 100n)).toThrow(/partCount/);
    expect(() => splitBill(bill, [{ lineId: "a", part: 0, weight: 1n }], 1, 7n)).toThrow(
      /multiple/,
    );
  });
});

describe("splitEqually (FR-BIL-03)", () => {
  it("divides 11,552.00 by 3 with the last share absorbing the remainder", () => {
    const parts = splitEqually(w5, 3, 100n);
    expect(parts.map((p) => p.totalMinor)).toEqual([385_000n, 385_000n, 385_200n]);
    expectExact(w5, parts);
  });

  it("handles a total smaller than one increment per share", () => {
    const bill = computeTotals({
      orderType: "takeaway",
      lines: [fixtureLine("a", 1, 1)],
      config: seedConfig,
    });
    const parts = splitEqually(bill, 3, 100n);
    expect(parts.map((p) => p.totalMinor)).toEqual([0n, 0n, 100n]);
    expectExact(bill, parts);
  });

  it("splits a zero bill and rejects a bad count", () => {
    const bill = computeTotals({
      orderType: "takeaway",
      lines: [fixtureLine("a", 1, 0)],
      config: seedConfig,
    });
    expect(splitEqually(bill, 2, 100n).map((p) => p.totalMinor)).toEqual([0n, 0n]);
    expect(() => splitEqually(bill, 0, 100n)).toThrow();
  });
});

describe("split by seat (FR-BIL-04)", () => {
  it("gives seat lines to their seat and shares unseated lines", () => {
    const { shares, seats } = seatShares([
      { id: "kottu", seat: 2 },
      { id: "prawns", seat: 1 },
      { id: "lime", seat: null },
      { id: "lager", seat: 2 },
      { id: "watalappan", seat: 1 },
    ]);
    expect(seats).toEqual([1, 2]);
    const parts = splitBill(w5, shares, 2, 100n);
    expectExact(w5, parts);
    expect(parts[0]!.lines.map((l) => l.lineId)).toEqual(["prawns", "lime", "watalappan"]);
  });

  it("needs at least one seat", () => {
    expect(() => seatShares([{ id: "a", seat: null }])).toThrow(/seat/);
  });
});

describe("regression: review M1 #1", () => {
  it("keeps net = gross − discount on each part of a discounted line split three ways", () => {
    const bill = computeTotals({
      orderType: "takeaway",
      lines: [
        {
          id: "a",
          qtyMilli: 1000n,
          unitPriceMinor: 101n,
          taxGroupId: "NONE",
          discount: { kind: "amount", amountMinor: 1n },
        },
      ],
      config: { ...seedConfig, roundingIncrementMinor: 1n },
    });
    const parts = splitBill(
      bill,
      [0, 1, 2].map((part) => ({ lineId: "a", part, weight: 1n })),
      3,
      1n,
    );
    expectExact(bill, parts);
  });
});

describe("delivery charge in a split", () => {
  it("follows the parts' net value", () => {
    const bill = computeTotals({
      orderType: "delivery",
      lines: [fixtureLine("a", 1, 1000), fixtureLine("b", 1, 3000)],
      deliveryChargeMinor: 40_000n,
      config: seedConfig,
    });
    const parts = splitBill(
      bill,
      [
        { lineId: "a", part: 0, weight: 1n },
        { lineId: "b", part: 1, weight: 1n },
      ],
      2,
      100n,
    );
    expect(parts.map((p) => p.deliveryChargeMinor)).toEqual([10_000n, 30_000n]);
    expectExact(bill, parts);
  });
});

describe("splitBill invariants (property)", () => {
  it("parts always add up exactly to the original", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            qty: fc.integer({ min: 1, max: 6 }),
            price: fc.integer({ min: 0, max: 20_000 }),
            split: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 4 }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        fc.integer({ min: 0, max: 50 }),
        (ls, delivery) => {
          const bill = computeTotals({
            orderType: "delivery",
            lines: ls.map((l, i) =>
              fixtureLine(String(i), l.qty, l.price, {
                discount:
                  i % 2
                    ? { kind: "amount", amountMinor: BigInt(l.qty) }
                    : { kind: "percent", percent: "7.5" },
              }),
            ),
            billDiscount: { kind: "amount", amountMinor: 333n },
            deliveryChargeMinor: BigInt(delivery) * 100n,
            config: {
              ...seedConfig,
              serviceCharge: { ratePercent: "10", orderTypes: ["delivery"] },
            },
          });
          const shares = ls.flatMap((l, i) =>
            l.split.map((part, k) => ({ lineId: String(i), part, weight: BigInt(k + 1) })),
          );
          const parts = splitBill(bill, shares, 4, 100n);
          expectExact(bill, parts);
          expect(parts.every((p) => p.totalMinor % 100n === 0n)).toBe(true);
        },
      ),
    );
  });
});
