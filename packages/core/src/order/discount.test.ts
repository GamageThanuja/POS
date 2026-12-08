import { describe, expect, it } from "vitest";
import { discountPercent } from "./discount";

describe("discountPercent (FR-PRM-03 limits)", () => {
  it("states a percent discount as given", () => {
    expect(discountPercent({ kind: "percent", percent: "10" }, 100_000n)).toBe("10");
  });

  it("converts an amount to a percent of its base, rounded up to 2 places so a limit is never beaten by rounding", () => {
    expect(discountPercent({ kind: "amount", amountMinor: 10_000n }, 100_000n)).toBe("10.00");
    expect(discountPercent({ kind: "amount", amountMinor: 10_001n }, 100_000n)).toBe("10.01");
    expect(discountPercent({ kind: "amount", amountMinor: 1n }, 300n)).toBe("0.34");
  });

  it("treats an amount above the base as 100%", () => {
    expect(discountPercent({ kind: "amount", amountMinor: 5_000n }, 1_000n)).toBe("100.00");
    expect(discountPercent({ kind: "amount", amountMinor: 1n }, 0n)).toBe("100.00");
  });
});
