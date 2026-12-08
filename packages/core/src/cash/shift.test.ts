import { describe, expect, it } from "vitest";
import {
  LKR_DENOMINATIONS_MINOR,
  checkClose,
  countTotal,
  expectedCash,
  handover,
  overDrawerLimit,
} from "./shift";

const rs = (n: number) => BigInt(n) * 100n;

describe("countTotal (W2, FR-CSH-02)", () => {
  it("W2 float: 2×1,000 + 2×500 + 15×100 + 6×50 + 5×20 + coins 100 = 5,000.00", () => {
    const total = countTotal(
      [
        { denominationMinor: rs(5000), count: 0 },
        { denominationMinor: rs(1000), count: 2 },
        { denominationMinor: rs(500), count: 2 },
        { denominationMinor: rs(100), count: 15 },
        { denominationMinor: rs(50), count: 6 },
        { denominationMinor: rs(20), count: 5 },
      ],
      rs(100),
    );
    expect(total).toBe(rs(5000));
  });

  it("P2 Z cash count totals 54,500.00", () => {
    expect(
      countTotal([
        { denominationMinor: rs(5000), count: 8 },
        { denominationMinor: rs(1000), count: 10 },
        { denominationMinor: rs(500), count: 6 },
        { denominationMinor: rs(100), count: 12 },
        { denominationMinor: rs(50), count: 4 },
        { denominationMinor: rs(20), count: 5 },
      ]),
    ).toBe(rs(54_500));
  });

  it("lists Rs. 5,000 down to Rs. 1", () => {
    expect(LKR_DENOMINATIONS_MINOR[0]).toBe(rs(5000));
    expect(LKR_DENOMINATIONS_MINOR.at(-1)).toBe(rs(1));
  });

  it("rejects bad counts", () => {
    expect(() => countTotal([{ denominationMinor: 100n, count: -1 }])).toThrow();
    expect(() => countTotal([{ denominationMinor: 100n, count: 1.5 }])).toThrow();
    expect(() => countTotal([{ denominationMinor: 0n, count: 1 }])).toThrow();
    expect(() => countTotal([], -1n)).toThrow();
  });
});

describe("expected cash and close (W12, P2)", () => {
  const xShift = {
    openingFloatMinor: rs(5000),
    cashSalesMinor: rs(51_200),
    cashTipsMinor: 0n,
    payInsMinor: 0n,
    dropsMinor: rs(30_000),
    payoutsMinor: rs(1_500),
    cashRefundsMinor: 0n,
  };

  it("P2 X / W12: expected in drawer 24,700.00", () => {
    expect(expectedCash(xShift)).toBe(rs(24_700));
  });

  it("includes pay-ins, tips and cash refunds", () => {
    expect(
      expectedCash({
        ...xShift,
        payInsMinor: rs(2000),
        cashTipsMinor: rs(300),
        cashRefundsMinor: rs(1000),
      }),
    ).toBe(rs(26_000));
  });

  it("W12: counted 24,500 → −200.00 SHORT, within the Rs. 500 limit", () => {
    expect(checkClose(rs(24_700), rs(24_500), rs(500))).toEqual({
      expectedMinor: rs(24_700),
      countedMinor: rs(24_500),
      differenceMinor: -rs(200),
      status: "SHORT",
      needsApproval: false,
    });
  });

  it("acceptance test: Rs. 600 short needs a manager PIN; over and exact are classified", () => {
    expect(checkClose(rs(1000), rs(400), rs(500)).needsApproval).toBe(true);
    expect(checkClose(rs(1000), rs(1600), rs(500))).toMatchObject({
      status: "OVER",
      needsApproval: true,
    });
    expect(checkClose(rs(1000), rs(1000), rs(500))).toMatchObject({
      status: "OK",
      needsApproval: false,
    });
    expect(checkClose(rs(1000), rs(1500), rs(500)).needsApproval).toBe(false);
    expect(() => checkClose(0n, 0n, -1n)).toThrow();
  });
});

describe("drawer limit and handover", () => {
  it("warns above the limit (FR-CSH-03)", () => {
    expect(overDrawerLimit(rs(50_001), rs(50_000))).toBe(true);
    expect(overDrawerLimit(rs(50_000), rs(50_000))).toBe(false);
  });

  it("W12: leave 5,000 and drop 19,500 of 24,500", () => {
    expect(handover(rs(24_500), rs(5000))).toEqual({
      floatLeftMinor: rs(5000),
      dropMinor: rs(19_500),
    });
    expect(handover(rs(3000), rs(5000))).toEqual({ floatLeftMinor: rs(3000), dropMinor: 0n });
    expect(handover(-1n, rs(5000))).toEqual({ floatLeftMinor: 0n, dropMinor: 0n });
  });
});
