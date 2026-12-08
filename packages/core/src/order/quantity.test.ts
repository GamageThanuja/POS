import { describe, expect, it } from "vitest";
import { milliToQuantity, quantityToMilli } from "./quantity";

describe("quantities (CLAUDE.md rule 2: numeric(18,3))", () => {
  it("parses decimal strings to thousandths", () => {
    expect(quantityToMilli("2")).toBe(2000n);
    expect(quantityToMilli("2.000")).toBe(2000n);
    expect(quantityToMilli("0.5")).toBe(500n);
    expect(quantityToMilli("1.25")).toBe(1250n);
    expect(quantityToMilli("12.345")).toBe(12_345n);
  });

  it("refuses anything that isn't a non-negative decimal with up to 3 places", () => {
    for (const bad of ["", "-1", "1.2345", "1e3", "abc", ".5", "1."])
      expect(() => quantityToMilli(bad), bad).toThrow(RangeError);
  });

  it("formats thousandths without trailing zeros", () => {
    expect(milliToQuantity(2000n)).toBe("2");
    expect(milliToQuantity(500n)).toBe("0.5");
    expect(milliToQuantity(1250n)).toBe("1.25");
    expect(milliToQuantity(12_345n)).toBe("12.345");
    expect(() => milliToQuantity(-1n)).toThrow(RangeError);
  });
});
