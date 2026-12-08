import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  addRatio,
  allocateMinor,
  maxMinor,
  minMinor,
  mulRatio,
  percentOf,
  percentToRatio,
  ratio,
  roundRatio,
  sumMinor,
} from "./minor";
import { RoundingMode } from "../money/rounding";

describe("ratio helpers", () => {
  it("reduces and normalises sign", () => {
    expect(ratio(10n, -4n)).toEqual({ num: -5n, den: 2n });
    expect(ratio(0n, 5n)).toEqual({ num: 0n, den: 1n });
    expect(() => ratio(1n, 0n)).toThrow(/zero/);
  });

  it("adds, multiplies and rounds exactly", () => {
    expect(addRatio(ratio(1n, 3n), ratio(1n, 6n))).toEqual({ num: 1n, den: 2n });
    expect(mulRatio(ratio(2n, 3n), ratio(3n, 4n))).toEqual({ num: 1n, den: 2n });
    expect(roundRatio(ratio(5n, 2n), RoundingMode.HALF_UP)).toBe(3n);
  });

  it("converts percentages without floats", () => {
    expect(percentToRatio("18")).toEqual({ num: 9n, den: 50n });
    expect(percentToRatio("12.5")).toEqual({ num: 1n, den: 8n });
    expect(percentOf(979_000n, "18")).toBe(176_220n); // 18% of 9,790.00
    expect(percentOf(5n, "10")).toBe(1n); // 0.5 → 1 (half up)
  });
});

describe("allocateMinor", () => {
  it("splits by weights with the remainder to the largest fraction", () => {
    expect(allocateMinor(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(allocateMinor(-100n, [1n, 1n, 1n])).toEqual([-34n, -33n, -33n]);
    expect(allocateMinor(10n, [ratio(1n, 2n), ratio(1n, 3n)])).toEqual([6n, 4n]);
  });

  it("splits evenly when every weight is zero", () => {
    expect(allocateMinor(5n, [0n, 0n])).toEqual([3n, 2n]);
  });

  it("rejects empty or negative weights", () => {
    expect(() => allocateMinor(1n, [])).toThrow();
    expect(() => allocateMinor(1n, [-1n, 2n])).toThrow(/≥ 0/);
  });

  it("always sums exactly and never moves more than one unit from the exact share", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -10_000_000n, max: 10_000_000n }),
        fc.array(fc.bigInt({ min: 0n, max: 1_000_000n }), { minLength: 1, maxLength: 12 }),
        (amount, weights) => {
          const parts = allocateMinor(amount, weights);
          expect(sumMinor(parts)).toBe(amount);
          const total = sumMinor(weights);
          if (total > 0n) {
            parts.forEach((p, i) => {
              const exact = (amount * weights[i]!) / total;
              const diff = p - exact;
              expect(diff >= -1n && diff <= 1n).toBe(true);
            });
          }
        },
      ),
    );
  });

  it("min and max", () => {
    expect(maxMinor(1n, 2n)).toBe(2n);
    expect(maxMinor(3n, 2n)).toBe(3n);
    expect(minMinor(1n, 2n)).toBe(1n);
    expect(minMinor(3n, 2n)).toBe(2n);
  });
});
