import { describe, expect, it } from "vitest";
import { buildDayJournal, checkBalanced } from "../accounting/posting";
import { computeRefund, type RefundableBill, type RefundableLine } from "./refund";

/**
 * Returns of a paid bill (URS §11 "Refund (full or chosen lines)"; owner
 * decision 2026-12-08: a refund reverses income, service charge, tax and
 * rounding by share). VAT 18% exclusive, service charge 10%.
 */
const VAT = "vat";
const line = (over: Partial<RefundableLine> & { id: string }): RefundableLine => ({
  parentId: null,
  qtyMilli: 1000n,
  refundedQtyMilli: 0n,
  netMinor: 100_000n,
  serviceChargeMinor: 10_000n,
  taxMinor: { [VAT]: 19_800n },
  reportGroup: "Food",
  ...over,
});

// Fish & Chips ×3 at Rs. 1,000 and one Lime juice Rs. 500 (Beverage).
const bill: RefundableBill = {
  lines: [
    line({
      id: "fish",
      qtyMilli: 3000n,
      netMinor: 300_000n,
      serviceChargeMinor: 30_000n,
      taxMinor: { [VAT]: 59_400n },
    }),
    line({
      id: "lime",
      netMinor: 50_000n,
      serviceChargeMinor: 5_000n,
      taxMinor: { [VAT]: 9_900n },
      reportGroup: "Beverage",
    }),
  ],
  inclusiveTaxIds: [],
  deliveryChargeMinor: 0n,
  roundingMinor: 0n,
};

const ok = (b: RefundableBill, req: { lineId: string; qtyMilli: bigint }[]) => {
  const r = computeRefund(b, req);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};

describe("computeRefund", () => {
  it("one of three Fish & Chips: a third of its net, service charge and VAT", () => {
    const r = ok(bill, [{ lineId: "fish", qtyMilli: 1000n }]);
    expect(r.lines).toEqual([
      {
        lineId: "fish",
        qtyMilli: 1000n,
        netMinor: 100_000n,
        serviceChargeMinor: 10_000n,
        taxMinor: { [VAT]: 19_800n },
        roundingMinor: 0n,
        amountMinor: 129_800n,
        reportGroup: "Food",
      },
    ]);
    expect(r.amountMinor).toBe(129_800n);
    expect(r.complete).toBe(false);
    expect(r.deliveryMinor).toBe(0n);
    expect(r.incomeByGroup).toEqual([{ group: "Food", amountMinor: 100_000n }]);
    expect(r.taxes).toEqual([{ taxId: VAT, amountMinor: 19_800n }]);
  });

  it("returns in parts add up to the whole line to the cent", () => {
    const odd: RefundableBill = {
      ...bill,
      lines: [
        line({
          id: "a",
          qtyMilli: 3000n,
          netMinor: 100_000n,
          serviceChargeMinor: 10_000n,
          taxMinor: { [VAT]: 19_801n },
        }),
      ],
    };
    const first = ok(odd, [{ lineId: "a", qtyMilli: 1000n }]);
    const second = ok({ ...odd, lines: [{ ...odd.lines[0]!, refundedQtyMilli: 1000n }] }, [
      { lineId: "a", qtyMilli: 1000n },
    ]);
    const third = ok({ ...odd, lines: [{ ...odd.lines[0]!, refundedQtyMilli: 2000n }] }, [
      { lineId: "a", qtyMilli: 1000n },
    ]);
    expect(first.amountMinor + second.amountMinor + third.amountMinor).toBe(129_801n);
    expect(third.complete).toBe(true);
  });

  it("the last return of a delivery order gives back the delivery charge and the rounding", () => {
    const d: RefundableBill = { ...bill, deliveryChargeMinor: 25_000n, roundingMinor: -30n };
    const part = ok(d, [{ lineId: "lime", qtyMilli: 1000n }]);
    expect(part.deliveryMinor).toBe(0n);
    // Rounding share by value: 64,900 of 454,300 × −30 → −4.
    expect(part.roundingMinor).toBe(-4n);
    expect(part.amountMinor).toBe(64_900n - 4n);
    const rest = ok({ ...d, lines: [d.lines[0]!, { ...d.lines[1]!, refundedQtyMilli: 1000n }] }, [
      { lineId: "fish", qtyMilli: 3000n },
    ]);
    expect(rest.complete).toBe(true);
    expect(rest.deliveryMinor).toBe(25_000n);
    expect(rest.roundingMinor).toBe(-26n);
    expect(part.amountMinor + rest.amountMinor).toBe(454_300n + 25_000n - 30n);
  });

  it("inclusive tax stays inside the net but is reversed as tax, not income", () => {
    const inc: RefundableBill = {
      lines: [
        line({ id: "x", netMinor: 118_000n, serviceChargeMinor: 0n, taxMinor: { gst: 18_000n } }),
      ],
      inclusiveTaxIds: ["gst"],
      deliveryChargeMinor: 0n,
      roundingMinor: 0n,
    };
    const r = ok(inc, [{ lineId: "x", qtyMilli: 1000n }]);
    expect(r.amountMinor).toBe(118_000n);
    expect(r.exclusiveTaxMinor).toBe(0n);
    expect(r.incomeByGroup).toEqual([{ group: "Food", amountMinor: 100_000n }]);
    expect(r.taxes).toEqual([{ taxId: "gst", amountMinor: 18_000n }]);
  });

  it("a combo's parts go back with it, in proportion", () => {
    const combo: RefundableBill = {
      ...bill,
      lines: [
        line({
          id: "meal",
          qtyMilli: 2000n,
          netMinor: 200_000n,
          serviceChargeMinor: 0n,
          taxMinor: {},
        }),
        line({
          id: "drink",
          parentId: "meal",
          qtyMilli: 2000n,
          netMinor: 10_000n,
          serviceChargeMinor: 0n,
          taxMinor: {},
          reportGroup: "Beverage",
        }),
        line({
          id: "free",
          parentId: "meal",
          qtyMilli: 2000n,
          netMinor: 0n,
          serviceChargeMinor: 0n,
          taxMinor: {},
        }),
        line({
          id: "lone",
          parentId: "meal",
          qtyMilli: 1n,
          netMinor: 0n,
          serviceChargeMinor: 0n,
          taxMinor: {},
        }),
      ],
    };
    const r = ok(combo, [{ lineId: "meal", qtyMilli: 1000n }]);
    expect(r.lines.map((l) => [l.lineId, l.qtyMilli, l.amountMinor])).toEqual([
      ["meal", 1000n, 100_000n],
      ["drink", 1000n, 5_000n],
      ["free", 1000n, 0n],
    ]);
    expect(r.incomeByGroup).toEqual([
      { group: "Food", amountMinor: 100_000n },
      { group: "Beverage", amountMinor: 5_000n },
    ]);
  });

  it("refuses what can't be returned", () => {
    const e = (req: { lineId: string; qtyMilli: bigint }[], b = bill) => {
      const r = computeRefund(b, req);
      return r.ok ? null : r.error;
    };
    expect(e([])).toEqual({ code: "EMPTY" });
    expect(e([{ lineId: "nope", qtyMilli: 1000n }])).toEqual({
      code: "UNKNOWN_LINE",
      lineId: "nope",
    });
    expect(e([{ lineId: "fish", qtyMilli: 0n }])).toEqual({ code: "BAD_QUANTITY", lineId: "fish" });
    expect(
      e([
        { lineId: "fish", qtyMilli: 1000n },
        { lineId: "fish", qtyMilli: 1000n },
      ]),
    ).toEqual({ code: "DUPLICATE_LINE", lineId: "fish" });
    expect(e([{ lineId: "fish", qtyMilli: 3001n }])).toEqual({
      code: "TOO_MUCH",
      lineId: "fish",
      leftMilli: 3000n,
    });
    const withChild: RefundableBill = {
      ...bill,
      lines: [
        ...bill.lines,
        line({ id: "kid", parentId: "fish", netMinor: 0n, serviceChargeMinor: 0n, taxMinor: {} }),
      ],
    };
    expect(e([{ lineId: "kid", qtyMilli: 1000n }], withChild)).toEqual({
      code: "NOT_TOP_LEVEL",
      lineId: "kid",
    });
    const free: RefundableBill = {
      ...bill,
      lines: [line({ id: "free", netMinor: 0n, serviceChargeMinor: 0n, taxMinor: {} })],
    };
    expect(e([{ lineId: "free", qtyMilli: 1000n }], free)).toEqual({ code: "ZERO" });
  });

  it("a bill with no value takes no rounding share", () => {
    const zero: RefundableBill = {
      lines: [line({ id: "z", netMinor: 0n, serviceChargeMinor: 0n, taxMinor: {} })],
      inclusiveTaxIds: [],
      deliveryChargeMinor: 500n,
      roundingMinor: 0n,
    };
    const r = ok(zero, [{ lineId: "z", qtyMilli: 1000n }]);
    expect(r.roundingMinor).toBe(0n);
    expect(r.amountMinor).toBe(500n);
  });

  it("posts a balanced reversing journal (FR-INT-01)", () => {
    const r = ok({ ...bill, deliveryChargeMinor: 25_000n }, [
      { lineId: "fish", qtyMilli: 3000n },
      { lineId: "lime", qtyMilli: 1000n },
    ]);
    const journal = buildDayJournal({
      salesByGroup: [],
      discountsMinor: 0n,
      serviceChargeMinor: 0n,
      taxes: [],
      deliveryMinor: 0n,
      roundingMinor: 0n,
      payments: [],
      tips: [],
      refunds: [
        {
          methodCode: "CASH",
          kind: "cash",
          amountMinor: r.amountMinor,
          incomeByGroup: r.incomeByGroup,
          serviceChargeMinor: r.serviceChargeMinor,
          deliveryMinor: r.deliveryMinor,
          taxes: r.taxes,
          roundingMinor: r.roundingMinor,
        },
      ],
      dropsMinor: 0n,
      payInsMinor: 0n,
      payouts: [],
      overShortMinor: 0n,
      floatsFromSafeMinor: 0n,
    });
    expect(checkBalanced(journal).ok).toBe(true);
  });
});
