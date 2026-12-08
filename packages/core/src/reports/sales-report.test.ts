import { describe, expect, it } from "vitest";
import {
  buildSalesReport,
  buildZExtras,
  type ReportBill,
  type ReportPayment,
} from "./sales-report";

const rs = (n: number) => BigInt(Math.round(n * 100));

function bill(
  p: Partial<ReportBill> & { gross: number; disc?: number; guests: number },
): ReportBill {
  const net = p.gross - (p.disc ?? 0);
  const sc = net / 10;
  return {
    subtotalMinor: rs(p.gross),
    discountMinor: rs(p.disc ?? 0),
    netMinor: rs(net),
    serviceChargeMinor: rs(sc),
    taxes: p.taxes ?? [],
    deliveryChargeMinor: 0n,
    roundingMinor: 0n,
    totalMinor: rs(net + sc),
    guests: p.guests,
    lines: p.lines ?? [],
  };
}

const pay = (
  methodCode: string,
  methodName: string,
  kind: ReportPayment["kind"],
  amount: number,
  n: number,
) =>
  Array.from({ length: n }, (_, i): ReportPayment => ({
    methodCode,
    methodName,
    kind,
    amountMinor: i === 0 ? rs(amount) : 0n,
    tipMinor: 0n,
  }));

/** P2 X report / shift close: 23 bills, 41 guests, gross 86,400, discounts 2,400 … total 92,400. */
const p2Shift = {
  bills: [
    ...Array.from({ length: 22 }, (_, i) => bill({ gross: 3600, guests: i < 18 ? 2 : 1 })),
    bill({ gross: 7200, disc: 2400, guests: 1 }),
  ],
  payments: [
    ...pay("CASH", "Cash", "cash", 51_200, 14),
    ...pay("CARD", "Card", "non_cash", 33_600, 7),
    ...pay("LANKAQR", "LankaQR", "non_cash", 7_600, 2),
  ],
  refunds: [],
  movements: [
    { kind: "drop" as const, amountMinor: rs(30_000) },
    { kind: "payout" as const, amountMinor: rs(1_500), category: "Vegetables (market)" },
  ],
  voids: [{ qtyMilli: 1000n, valueMinor: rs(650) }],
  openingFloatMinor: rs(5000),
  differenceLimitMinor: rs(500),
};

describe("X report (P2)", () => {
  const r = buildSalesReport({ ...p2Shift, countedMinor: null });

  it("SALES matches P2 field for field", () => {
    expect(r.sales).toEqual({
      bills: 23,
      guests: 41,
      grossMinor: rs(86_400),
      discountsMinor: rs(2_400),
      netMinor: rs(84_000),
      serviceChargeMinor: rs(8_400),
      taxes: [],
      deliveryMinor: 0n,
      roundingMinor: 0n,
      totalSalesMinor: rs(92_400),
      averageBillMinor: rs(4_017.39),
      refunds: { count: 0, amountMinor: 0n },
    });
  });

  it("PAYMENTS: Cash (14) 51,200, Card (7) 33,600, LankaQR (2) 7,600, total 92,400", () => {
    expect(r.payments.methods).toEqual([
      { code: "CASH", name: "Cash", count: 14, amountMinor: rs(51_200) },
      { code: "CARD", name: "Card", count: 7, amountMinor: rs(33_600) },
      { code: "LANKAQR", name: "LankaQR", count: 2, amountMinor: rs(7_600) },
    ]);
    expect(r.payments.totalCollectedMinor).toBe(rs(92_400));
  });

  it("CASH DRAWER: expected 24,700 with the payout listed; no close on an X", () => {
    expect(r.drawer).toMatchObject({
      openingFloatMinor: rs(5000),
      cashSalesMinor: rs(51_200),
      dropsMinor: rs(30_000),
      payoutsMinor: rs(1_500),
      payouts: [{ category: "Vegetables (market)", amountMinor: rs(1_500) }],
      expectedMinor: rs(24_700),
      close: null,
    });
    expect(r.voids).toEqual({ qtyMilli: 1000n, valueMinor: rs(650) });
  });
});

describe("shift close (P2, W12)", () => {
  it("counted 24,700 → 0.00 OK; counted 24,500 → −200.00 SHORT", () => {
    expect(buildSalesReport({ ...p2Shift, countedMinor: rs(24_700) }).drawer.close).toMatchObject({
      differenceMinor: 0n,
      status: "OK",
    });
    expect(buildSalesReport({ ...p2Shift, countedMinor: rs(24_500) }).drawer.close).toMatchObject({
      differenceMinor: -rs(200),
      status: "SHORT",
      needsApproval: false,
    });
  });
});

describe("refunds, tips, taxes (owner decisions)", () => {
  it("refunds are a separate line and reduce payments per method and the drawer", () => {
    const r = buildSalesReport({
      bills: [
        bill({
          gross: 1000,
          guests: 2,
          taxes: [{ id: "vat", name: "VAT", inclusive: false, amountMinor: rs(198) }],
        }),
      ],
      payments: [
        {
          methodCode: "CASH",
          methodName: "Cash",
          kind: "cash",
          amountMinor: rs(1100),
          tipMinor: rs(100),
        },
      ],
      refunds: [
        { methodCode: "CASH", methodName: "Cash", kind: "cash", amountMinor: rs(300) },
        { methodCode: "CARD", methodName: "Card", kind: "non_cash", amountMinor: rs(200) },
      ],
      movements: [
        { kind: "pay_in", amountMinor: rs(2000) },
        { kind: "payout", amountMinor: rs(50) },
      ],
      voids: [],
      openingFloatMinor: 0n,
      countedMinor: null,
      differenceLimitMinor: 0n,
    });
    expect(r.sales.refunds).toEqual({ count: 2, amountMinor: rs(500) });
    expect(r.sales.taxes).toEqual([{ name: "VAT", inclusive: false, amountMinor: rs(198) }]);
    expect(r.payments.methods).toEqual([
      { code: "CASH", name: "Cash", count: 1, amountMinor: rs(800) },
      { code: "CARD", name: "Card", count: 0, amountMinor: -rs(200) },
    ]);
    expect(r.payments.tips).toEqual({ count: 1, amountMinor: rs(100) });
    expect(r.drawer.payouts).toEqual([{ category: "Other", amountMinor: rs(50) }]);
    expect(r.drawer.expectedMinor).toBe(rs(1100 + 100 + 2000 - 50 - 300));
  });

  it("an empty period reports zeros", () => {
    const r = buildSalesReport({
      bills: [],
      payments: [],
      refunds: [],
      movements: [],
      voids: [],
      openingFloatMinor: 0n,
      countedMinor: 0n,
      differenceLimitMinor: 0n,
    });
    expect(r.sales.averageBillMinor).toBe(0n);
    expect(r.drawer.close?.status).toBe("OK");
  });
});

describe("Z report (P2)", () => {
  const zBills = [
    bill({
      gross: 351_950,
      disc: 7_950,
      guests: 171,
      lines: [
        { category: "Bar", qtyMilli: 61_000n, grossMinor: rs(45_150) },
        { category: "Food", qtyMilli: 214_000n, grossMinor: rs(248_600) },
        { category: "Beverages", qtyMilli: 133_000n, grossMinor: rs(58_200) },
      ],
    }),
    ...Array.from({ length: 95 }, () => bill({ gross: 0, guests: 0 })),
  ];

  it("SALES, PAYMENTS and CASH DRAWER match P2", () => {
    const r = buildSalesReport({
      bills: zBills,
      payments: [
        ...pay("CASH", "Cash", "cash", 201_400, 58),
        ...pay("CARD", "Card", "non_cash", 146_800, 31),
        ...pay("LANKAQR", "LankaQR", "non_cash", 30_200, 7),
      ],
      refunds: [],
      movements: [
        { kind: "pay_in", amountMinor: rs(2_000) },
        { kind: "drop", amountMinor: rs(150_000) },
        { kind: "payout", amountMinor: rs(1_500), category: "Vegetables (market)" },
        { kind: "payout", amountMinor: rs(2_200), category: "Gas cylinder" },
      ],
      voids: [
        { qtyMilli: 2000n, valueMinor: rs(1_500) },
        { qtyMilli: 1000n, valueMinor: rs(650) },
      ],
      openingFloatMinor: rs(5000),
      countedMinor: rs(54_500),
      differenceLimitMinor: rs(500),
    });
    expect(r.sales).toMatchObject({
      bills: 96,
      guests: 171,
      grossMinor: rs(351_950),
      discountsMinor: rs(7_950),
      netMinor: rs(344_000),
      serviceChargeMinor: rs(34_400),
      totalSalesMinor: rs(378_400),
      averageBillMinor: rs(3_941.67),
    });
    expect(r.payments.totalCollectedMinor).toBe(rs(378_400));
    expect(r.drawer).toMatchObject({
      payInsMinor: rs(2_000),
      dropsMinor: rs(150_000),
      payoutsMinor: rs(3_700),
      expectedMinor: rs(54_700),
    });
    expect(r.drawer.close).toMatchObject({ differenceMinor: -rs(200), status: "SHORT" });
    expect(r.voids.valueMinor).toBe(rs(2_150));
  });

  it("CASH COUNT, SALES BY CATEGORY and SHIFTS", () => {
    const z = buildZExtras(
      zBills,
      [
        { denominationMinor: rs(1000), count: 10 },
        { denominationMinor: rs(5000), count: 5 },
        { denominationMinor: rs(5000), count: 3 },
        { denominationMinor: rs(500), count: 6 },
        { denominationMinor: rs(100), count: 12 },
        { denominationMinor: rs(50), count: 4 },
        { denominationMinor: rs(20), count: 5 },
        { denominationMinor: rs(10), count: 0 },
      ],
      0n,
      [
        {
          number: "S-0311",
          cashierName: "Thanuja",
          openedAt: new Date("2026-12-05T08:00:00+05:30"),
          closedAt: new Date("2026-12-05T14:00:00+05:30"),
          totalSalesMinor: rs(142_300),
          differenceMinor: -rs(200),
        },
        {
          number: "S-0312",
          cashierName: "Nimal",
          openedAt: new Date("2026-12-05T14:00:00+05:30"),
          closedAt: new Date("2026-12-05T22:15:00+05:30"),
          totalSalesMinor: rs(236_100),
          differenceMinor: 0n,
        },
      ],
    );
    expect(z.cashCount.map((c) => [c.denominationMinor, c.count, c.amountMinor])).toEqual([
      [rs(5000), 8, rs(40_000)],
      [rs(1000), 10, rs(10_000)],
      [rs(500), 6, rs(3_000)],
      [rs(100), 12, rs(1_200)],
      [rs(50), 4, rs(200)],
      [rs(20), 5, rs(100)],
    ]);
    expect(z.categories).toEqual([
      { name: "Food", qtyMilli: 214_000n, grossMinor: rs(248_600) },
      { name: "Beverages", qtyMilli: 133_000n, grossMinor: rs(58_200) },
      { name: "Bar", qtyMilli: 61_000n, grossMinor: rs(45_150) },
    ]);
    expect(z.shifts.map((s) => s.status)).toEqual(["Short", "Balanced"]);
  });

  it("orders equal categories by name and labels an over shift", () => {
    const z = buildZExtras(
      [
        bill({
          gross: 2,
          guests: 1,
          lines: [
            { category: "B", qtyMilli: 1000n, grossMinor: 100n },
            { category: "A", qtyMilli: 1000n, grossMinor: 100n },
          ],
        }),
      ],
      [],
      0n,
      [
        {
          number: "S-1",
          cashierName: "x",
          openedAt: new Date(0),
          closedAt: new Date(0),
          totalSalesMinor: 0n,
          differenceMinor: 5n,
        },
      ],
    );
    expect(z.categories.map((c) => c.name)).toEqual(["A", "B"]);
    expect(z.shifts[0]!.status).toBe("Over");
  });
});
