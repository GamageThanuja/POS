import { describe, expect, it } from "vitest";
import {
  formatMinor,
  formatQty,
  renderReport,
  reportNumber,
  type PrintLine,
  type ReportDoc,
} from "./document";
import { P2_Z_COUNT, P2_Z_INPUT, P2_Z_SHIFTS, p2ShiftInput } from "./p2-fixtures";
import { buildSalesReport, buildZExtras, type ReportInput } from "./sales-report";

const W = 48;
/** Label left, value right, padded to the 48-column paper (P2). */
const lr = (l: string, r: string) => l.padEnd(W - r.length) + r;
const rs = (n: number) => BigInt(Math.round(n * 100));
const text = (lines: PrintLine[]) => lines.map((l) => l.text);

const header = {
  shopName: "My Restaurant",
  businessDate: "2026-12-05",
  terminal: "Counter 1",
  cashier: "Thanuja",
  openedAt: new Date("2026-12-05T08:00:00+05:30"),
};

const footer = (closing: string) => [
  "=".repeat(W),
  "",
  "Cashier    : ______________________",
  "",
  "Supervisor : ______________________",
  "",
  closing,
];

/** docs/printouts/P2-x-shift-z.png, X REPORT, transcribed. */
const P2_X = [
  "My Restaurant",
  "X REPORT",
  "Interim - shift still open",
  "================================================",
  "Report No                                 X-0187",
  "Business date                         05/12/2026",
  "Terminal                               Counter 1",
  "Cashier                                  Thanuja",
  "Opened                          05/12/2026 08:00",
  "Printed                         05/12/2026 10:30",
  "------------------------------------------------",
  "SALES",
  "Bills                                         23",
  "Guests                                        41",
  "Gross sales                            86,400.00",
  "Discounts                              -2,400.00",
  "Net sales                              84,000.00",
  "Service charge                          8,400.00",
  "TOTAL SALES                            92,400.00",
  "Average bill                            4,017.39",
  "------------------------------------------------",
  "PAYMENTS",
  "Cash (14)                              51,200.00",
  "Card (7)                               33,600.00",
  "LankaQR (2)                             7,600.00",
  "Total collected                        92,400.00",
  "------------------------------------------------",
  "CASH DRAWER",
  "Opening float                           5,000.00",
  "+ Cash sales                           51,200.00",
  "- Cash drops (to safe)                -30,000.00",
  "- Payouts                              -1,500.00",
  "    Vegetables (market)                 1,500.00",
  "Expected in drawer                     24,700.00",
  "------------------------------------------------",
  "VOIDS (not in sales)",
  "Voided items (1)                          650.00",
  ...footer("*** NOT A CLOSE ***"),
];

function shiftDoc(input: ReportInput, over: Partial<ReportDoc> = {}): ReportDoc {
  return {
    kind: "SHIFT",
    header: {
      ...header,
      number: "S-0311",
      closedAt: new Date("2026-12-05T14:00:00+05:30"),
    },
    report: buildSalesReport(input),
    openingDifferenceMinor: 0n,
    z: null,
    ...over,
  };
}

describe("renderReport matches P2 line for line (FR-CSH-08, -09, -11)", () => {
  it("X report", () => {
    const lines = renderReport({
      kind: "X",
      header: { ...header, number: "X-0187", closedAt: new Date("2026-12-05T10:30:00+05:30") },
      report: buildSalesReport(p2ShiftInput(null)),
      openingDifferenceMinor: 0n,
      z: null,
    });
    expect(text(lines)).toEqual(P2_X);
    expect(lines.every((l) => l.text.length <= W)).toBe(true);
    expect(lines[1]).toEqual({ text: "X REPORT", big: true, bold: true, center: true });
    expect(lines.find((l) => l.text.startsWith("TOTAL SALES"))?.bold).toBe(true);
    expect(lines.find((l) => l.text.startsWith("Expected in drawer"))?.bold).toBe(true);
  });

  it("shift close: same sections plus Counted and a tall Difference", () => {
    const lines = renderReport(shiftDoc(p2ShiftInput(rs(24_700))));
    const expected = [
      ...P2_X.slice(0, 34),
      lr("Counted", "24,700.00"),
      lr("Difference", "0.00 OK"),
      ...P2_X.slice(34, 37),
      ...footer("*** END OF SHIFT ***"),
    ];
    expected[1] = "SHIFT CLOSE";
    expected[2] = "Shift closed - handover";
    expected[4] = lr("Report No", "S-0311");
    expected[9] = lr("Closed", "05/12/2026 14:00");
    expect(text(lines)).toEqual(expected);
    expect(lines.find((l) => l.text.startsWith("Difference"))).toMatchObject({
      bold: true,
      tall: true,
    });
  });

  it("Z report", () => {
    const report = buildSalesReport(P2_Z_INPUT);
    const lines = renderReport({
      kind: "Z",
      header: {
        shopName: "My Restaurant",
        number: "Z-0042",
        businessDate: "2026-12-05",
        terminal: "Counter 1",
        openedAt: new Date("2026-12-05T08:00:00+05:30"),
        closedAt: new Date("2026-12-05T22:15:00+05:30"),
      },
      report,
      openingDifferenceMinor: 0n,
      z: buildZExtras(P2_Z_INPUT.bills, P2_Z_COUNT, 0n, P2_Z_SHIFTS),
    });
    const dash = "-".repeat(W);
    expect(text(lines)).toEqual([
      "My Restaurant",
      "Z REPORT",
      "End of day - counters reset",
      "=".repeat(W),
      lr("Report No", "Z-0042"),
      lr("Business date", "05/12/2026"),
      lr("Terminal", "Counter 1"),
      lr("Opened", "05/12/2026 08:00"),
      lr("Closed", "05/12/2026 22:15"),
      dash,
      "SALES",
      lr("Bills", "96"),
      lr("Guests", "171"),
      lr("Gross sales", "351,950.00"),
      lr("Discounts", "-7,950.00"),
      lr("Net sales", "344,000.00"),
      lr("Service charge", "34,400.00"),
      lr("TOTAL SALES", "378,400.00"),
      lr("Average bill", "3,941.67"),
      dash,
      "PAYMENTS",
      lr("Cash (58)", "201,400.00"),
      lr("Card (31)", "146,800.00"),
      lr("LankaQR (7)", "30,200.00"),
      lr("Total collected", "378,400.00"),
      dash,
      "CASH DRAWER",
      lr("Opening float", "5,000.00"),
      lr("+ Cash sales", "201,400.00"),
      lr("+ Pay-ins", "2,000.00"),
      lr("- Cash drops (to safe)", "-150,000.00"),
      lr("- Payouts", "-3,700.00"),
      lr("    Vegetables (market)", "1,500.00"),
      lr("    Gas cylinder", "2,200.00"),
      lr("Expected in drawer", "54,700.00"),
      lr("Counted", "54,500.00"),
      lr("Difference", "-200.00 SHORT"),
      dash,
      "CASH COUNT",
      lr("   5000 x 8", "40,000.00"),
      lr("   1000 x 10", "10,000.00"),
      lr("    500 x 6", "3,000.00"),
      lr("    100 x 12", "1,200.00"),
      lr("     50 x 4", "200.00"),
      lr("     20 x 5", "100.00"),
      lr("  Total counted", "54,500.00"),
      dash,
      "SALES BY CATEGORY",
      lr("Food (214)", "248,600.00"),
      lr("Beverages (133)", "58,200.00"),
      lr("Bar (61)", "45,150.00"),
      dash,
      "SHIFTS",
      lr("#1 Thanuja", "142,300.00"),
      lr("   08:00 - 14:00", "Short 200.00"),
      lr("#2 Nimal", "236,100.00"),
      lr("   14:00 - 22:15", "Balanced"),
      dash,
      "VOIDS (not in sales)",
      lr("Voided items (3)", "2,150.00"),
      ...footer("*** END OF DAY ***"),
    ]);
  });
});

describe("lines beyond P2 appear only when non-zero (owner decisions)", () => {
  it("taxes, delivery, rounding, refunds, tips, floats from safe, cash refunds, opening difference, loose coins", () => {
    const input: ReportInput = {
      bills: [
        {
          subtotalMinor: rs(1000),
          discountMinor: 0n,
          netMinor: rs(1000),
          serviceChargeMinor: rs(100),
          taxes: [
            { id: "vat", name: "VAT 18%", inclusive: false, amountMinor: rs(198) },
            { id: "sscl", name: "SSCL 2.5%", inclusive: true, amountMinor: rs(24.39) },
          ],
          deliveryChargeMinor: rs(250),
          roundingMinor: rs(0.4) * -1n,
          totalMinor: rs(1547.6),
          guests: 2,
          lines: [],
        },
      ],
      payments: [
        {
          methodCode: "CASH",
          methodName: "Cash",
          kind: "cash",
          amountMinor: rs(1547.6),
          tipMinor: rs(100),
        },
      ],
      refunds: [{ methodCode: "CASH", methodName: "Cash", kind: "cash", amountMinor: rs(500) }],
      movements: [],
      voids: [],
      openingFloatMinor: rs(4900),
      floatsFromSafeMinor: rs(3000),
      countedMinor: rs(9047.6),
      differenceLimitMinor: rs(500),
    };
    const t = text(renderReport(shiftDoc(input, { openingDifferenceMinor: -rs(100) })));
    expect(t).toEqual(
      expect.arrayContaining([
        lr("VAT 18%", "198.00"),
        lr("Delivery charges", "250.00"),
        lr("Rounding", "-0.40"),
        lr("TOTAL SALES", "1,547.60"),
        lr("  incl. SSCL 2.5%", "24.39"),
        lr("Refunds (1)", "-500.00"),
        lr("Cash (1)", "1,047.60"),
        lr("Tips (1)", "100.00"),
        lr("+ Floats from safe", "3,000.00"),
        lr("+ Cash tips", "100.00"),
        lr("- Cash refunds", "-500.00"),
        lr("Expected in drawer", "9,047.60"),
        lr("Difference", "0.00 OK"),
        lr("Opening difference", "-100.00 SHORT"),
      ]),
    );
    expect(t).not.toContain(lr("Discounts", "0.00"));
    expect(t.some((l) => l.startsWith("VOIDS"))).toBe(false);
    expect(t.some((l) => l.startsWith("- Payouts"))).toBe(false);

    // Z: opening differences are part of the day's difference; loose coins in the count.
    const z = renderReport({
      ...shiftDoc(input, { openingDifferenceMinor: rs(50) }),
      kind: "Z",
      z: buildZExtras([], [{ denominationMinor: rs(1), count: 3 }], rs(0.5), []),
    });
    expect(text(z)).toEqual(
      expect.arrayContaining([
        lr("  incl. opening differences", "+50.00"),
        lr("      1 x 3", "3.00"),
        lr("  Coins", "0.50"),
        lr("  Total counted", "3.50"),
      ]),
    );
    expect(text(z).some((l) => l.startsWith("Cashier "))).toBe(true);
    expect(text(z).some((l) => l === "SHIFTS")).toBe(false);
  });

  it("an over shift and an empty period", () => {
    const over = renderReport(shiftDoc(p2ShiftInput(rs(24_750))));
    expect(text(over)).toContain(lr("Difference", "+50.00 OVER"));
    const empty = renderReport(
      shiftDoc({
        bills: [],
        payments: [],
        refunds: [],
        movements: [],
        voids: [],
        openingFloatMinor: 0n,
        countedMinor: null,
        differenceLimitMinor: 0n,
      }),
    );
    expect(text(empty)).toContain(lr("Total collected", "0.00"));
    expect(text(empty).some((l) => l.startsWith("Average bill"))).toBe(false);
    expect(text(empty).some((l) => l.startsWith("Counted"))).toBe(false);
  });

  it("wraps a long label and shows shift lines over or balanced", () => {
    const lines = renderReport(
      {
        kind: "Z",
        header: { ...header, number: "Z-0001", closedAt: header.openedAt },
        report: buildSalesReport({
          ...p2ShiftInput(rs(24_700)),
          movements: [
            {
              kind: "payout",
              amountMinor: rs(10),
              category: "A very long payout category name that will not fit on one line",
            },
          ],
        }),
        openingDifferenceMinor: 0n,
        z: buildZExtras([], [], 0n, [{ ...P2_Z_SHIFTS[0]!, differenceMinor: rs(5) }]),
      },
      { width: 32 },
    );
    expect(lines.every((l) => l.text.length <= 32)).toBe(true);
    const at = text(lines).indexOf("    A very long payout");
    expect(text(lines).slice(at, at + 4)).toEqual([
      "    A very long payout",
      "    category name that",
      "    will not fit on one",
      "    line".padEnd(32 - 5) + "10.00",
    ]);
    expect(text(lines)).toContain("   08:00 - 14:00".padEnd(32 - 9) + "Over 5.00");
  });
});

describe("formatting", () => {
  it("money, quantities and report numbers", () => {
    expect(formatMinor(0n)).toBe("0.00");
    expect(formatMinor(5n)).toBe("0.05");
    expect(formatMinor(-123456789n)).toBe("-1,234,567.89");
    expect(formatQty(214_000n)).toBe("214");
    expect(formatQty(1_500n)).toBe("1.5");
    expect(formatQty(250n)).toBe("0.25");
    expect(reportNumber("X", 187)).toBe("X-0187");
    expect(reportNumber("Z", 12345)).toBe("Z-12345");
  });
});
