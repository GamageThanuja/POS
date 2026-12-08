import type { ReportBill, ReportInput, ReportPayment, ZShift } from "./sales-report";

/**
 * The sample figures printed on docs/printouts/P2-x-shift-z.png, as report
 * inputs. Shared by the report and layout tests; also used by the web E2E to
 * cross-check the on-screen report.
 */

const rs = (n: number) => BigInt(Math.round(n * 100));

function bill(
  gross: number,
  guests: number,
  disc = 0,
  lines: ReportBill["lines"] = [],
): ReportBill {
  const net = gross - disc;
  const sc = net / 10;
  return {
    subtotalMinor: rs(gross),
    discountMinor: rs(disc),
    netMinor: rs(net),
    serviceChargeMinor: rs(sc),
    taxes: [],
    deliveryChargeMinor: 0n,
    roundingMinor: 0n,
    totalMinor: rs(net + sc),
    guests,
    lines,
  };
}

/** `count` payments of one method adding up to `amount`. */
function pays(
  methodCode: string,
  methodName: string,
  kind: ReportPayment["kind"],
  amount: number,
  count: number,
): ReportPayment[] {
  return Array.from({ length: count }, (_, i) => ({
    methodCode,
    methodName,
    kind,
    amountMinor: i === 0 ? rs(amount) : 0n,
    tipMinor: 0n,
  }));
}

/** P2 X report and shift close: 23 bills, 41 guests, gross 86,400 … total 92,400. */
export function p2ShiftInput(countedMinor: bigint | null): ReportInput {
  return {
    bills: [
      ...Array.from({ length: 22 }, (_, i) => bill(3600, i < 18 ? 2 : 1)),
      bill(7200, 1, 2400),
    ],
    payments: [
      ...pays("CASH", "Cash", "cash", 51_200, 14),
      ...pays("CARD", "Card", "non_cash", 33_600, 7),
      ...pays("LANKAQR", "LankaQR", "non_cash", 7_600, 2),
    ],
    refunds: [],
    movements: [
      { kind: "drop", amountMinor: rs(30_000) },
      { kind: "payout", amountMinor: rs(1_500), category: "Vegetables (market)" },
    ],
    voids: [{ qtyMilli: 1000n, valueMinor: rs(650) }],
    openingFloatMinor: rs(5000),
    countedMinor,
    differenceLimitMinor: rs(500),
  };
}

export const P2_Z_BILLS: ReportBill[] = [
  bill(351_950, 171, 7_950, [
    { category: "Bar", qtyMilli: 61_000n, grossMinor: rs(45_150) },
    { category: "Food", qtyMilli: 214_000n, grossMinor: rs(248_600) },
    { category: "Beverages", qtyMilli: 133_000n, grossMinor: rs(58_200) },
  ]),
  ...Array.from({ length: 95 }, () => bill(0, 0)),
];

/** P2 Z report: 96 bills, total 378,400, counted 54,500 → −200.00 SHORT. */
export const P2_Z_INPUT: ReportInput = {
  bills: P2_Z_BILLS,
  payments: [
    ...pays("CASH", "Cash", "cash", 201_400, 58),
    ...pays("CARD", "Card", "non_cash", 146_800, 31),
    ...pays("LANKAQR", "LankaQR", "non_cash", 30_200, 7),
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
};

export const P2_Z_COUNT = [
  { denominationMinor: rs(5000), count: 8 },
  { denominationMinor: rs(1000), count: 10 },
  { denominationMinor: rs(500), count: 6 },
  { denominationMinor: rs(100), count: 12 },
  { denominationMinor: rs(50), count: 4 },
  { denominationMinor: rs(20), count: 5 },
];

export const P2_Z_SHIFTS: ZShift[] = [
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
];
