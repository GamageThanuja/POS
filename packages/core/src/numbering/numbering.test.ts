import { describe, expect, it } from "vitest";
import {
  blockRemaining,
  formatBillNumber,
  formatReportNumber,
  orderNumber,
  reserveBlock,
  takeFromBlock,
} from "./index";

describe("formats", () => {
  it("bill numbers per register", () => {
    expect(formatBillNumber("A", 4812)).toBe("A-004812");
    expect(formatBillNumber("B2", 1234567n)).toBe("B2-1234567");
    expect(() => formatBillNumber("a-", 1)).toThrow(/prefix/);
    expect(() => formatBillNumber("A", 0)).toThrow(/≥ 1/);
  });

  it("report numbers as in P2", () => {
    expect(formatReportNumber("Z", 42)).toBe("Z-0042");
    expect(formatReportNumber("X", 187)).toBe("X-0187");
    expect(formatReportNumber("S", 311)).toBe("S-0311");
  });

  it("order numbers per day", () => {
    expect(orderNumber(1001, 24)).toBe(1024);
    expect(() => orderNumber(0, 1)).toThrow();
    expect(() => orderNumber(1001, 0)).toThrow();
  });
});

describe("offline number blocks (FR-OFF-03)", () => {
  it("reserves disjoint blocks and issues each number once", () => {
    const a = reserveBlock(101n, 3);
    const b = reserveBlock(a.nextFree, 3);
    expect(a.block).toEqual({ start: 101n, end: 103n, next: 101n });
    expect(b.block.start).toBe(104n);

    let block = a.block;
    const issued: bigint[] = [];
    for (;;) {
      const t = takeFromBlock(block);
      if (!t) break;
      issued.push(t.number);
      block = t.block;
    }
    expect(issued).toEqual([101n, 102n, 103n]);
    expect(blockRemaining(block)).toBe(0n);
    expect(blockRemaining(b.block)).toBe(3n);
  });

  it("validates sizes", () => {
    expect(() => reserveBlock(1n, 0)).toThrow();
    expect(() => reserveBlock(0n, 5)).toThrow();
  });
});
