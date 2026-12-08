import { describe, expect, it } from "vitest";
import { isValidLast4, quickCash, settle } from "./tender";

describe("settle (W11)", () => {
  it("card 5,000 + cash 6,855 on 11,552.00 gives change 303.00", () => {
    const r = settle(1_155_200n, [
      { methodCode: "CARD", kind: "non_cash", amountMinor: 500_000n },
      { methodCode: "CASH", kind: "cash", amountMinor: 685_500n },
    ]);
    expect(r).toEqual({
      ok: true,
      value: {
        dueMinor: 1_155_200n,
        tenderedMinor: 1_185_500n,
        remainingMinor: 0n,
        changeMinor: 30_300n,
        cashAppliedMinor: 655_200n,
        complete: true,
      },
    });
  });

  it("shows the remaining amount live while incomplete", () => {
    const r = settle(1_000n, [{ methodCode: "CARD", kind: "non_cash", amountMinor: 400n }]);
    expect(r.ok && r.value).toMatchObject({
      remainingMinor: 600n,
      changeMinor: 0n,
      complete: false,
    });
  });

  it("refuses non-cash over the amount due (no change from a card)", () => {
    expect(
      settle(1_000n, [
        { methodCode: "CASH", kind: "cash", amountMinor: 500n },
        { methodCode: "ACCOUNT", kind: "credit", amountMinor: 1_200n },
      ]),
    ).toEqual({ ok: false, error: { code: "NON_CASH_EXCEEDS_DUE", excessMinor: 200n } });
  });

  it("refuses negative tenders and a negative due", () => {
    expect(settle(1n, [{ methodCode: "CASH", kind: "cash", amountMinor: -1n }])).toEqual({
      ok: false,
      error: { code: "NEGATIVE_AMOUNT", methodCode: "CASH" },
    });
    expect(() => settle(-1n, [])).toThrow();
  });
});

describe("quick cash and references", () => {
  it("exact fills the remaining; notes add up", () => {
    expect(quickCash(0n, 655_200n, "exact")).toBe(655_200n);
    expect(quickCash(500_000n, 655_200n, { addMinor: 100_000n })).toBe(600_000n);
  });

  it("accepts only 4 digits as a card reference", () => {
    expect(isValidLast4("4821")).toBe(true);
    expect(isValidLast4("4821 1234")).toBe(false);
    expect(isValidLast4("48a1")).toBe(false);
  });
});
