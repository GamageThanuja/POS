import { describe, expect, it } from "vitest";
import { parseRupees, rs, toEntry } from "./format";

describe("money formatting", () => {
  it("formats minor units with thousands separators and 2 decimals", () => {
    expect(rs("0")).toBe("0.00");
    expect(rs(377600n)).toBe("3,776.00");
    expect(rs("123456789")).toBe("1,234,567.89");
    expect(rs(-30n)).toBe("-0.30");
  });

  it("parses keyed amounts without floating point", () => {
    expect(parseRupees("1500")).toBe(150000n);
    expect(parseRupees("1,500.5")).toBe(150050n);
    expect(parseRupees("0.05")).toBe(5n);
    expect(parseRupees("12.")).toBe(1200n);
    expect(parseRupees("")).toBeNull();
    expect(parseRupees("1.234")).toBeNull();
    expect(parseRupees("-1")).toBeNull();
  });

  it("round-trips the keypad entry", () => {
    expect(toEntry(150000n)).toBe("1500");
    expect(toEntry(150050n)).toBe("1500.50");
  });
});
