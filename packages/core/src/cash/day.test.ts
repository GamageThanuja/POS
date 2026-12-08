import { describe, expect, it } from "vitest";
import { localDate, nextBusinessDate } from "./day";

describe("business day (FR-CSH-12, NFR-09)", () => {
  it("is today's date in Asia/Colombo, which runs 5:30 ahead of UTC", () => {
    expect(localDate(new Date("2026-12-05T18:29:00Z"))).toBe("2026-12-05");
    expect(localDate(new Date("2026-12-05T18:30:00Z"))).toBe("2026-12-06");
    expect(localDate(new Date("2026-12-05T18:30:00Z"), "UTC")).toBe("2026-12-05");
  });

  it("takes the later of today and the day after the last closed day", () => {
    expect(nextBusinessDate("2026-12-06", null)).toBe("2026-12-06");
    // Z at 01:00 on the 6th closed the 5th: the 6th starts normally.
    expect(nextBusinessDate("2026-12-06", "2026-12-05")).toBe("2026-12-06");
    // A second day after a Z on the same calendar date takes the next date.
    expect(nextBusinessDate("2026-12-05", "2026-12-05")).toBe("2026-12-06");
    expect(nextBusinessDate("2026-12-31", "2026-12-31")).toBe("2027-01-01");
    expect(nextBusinessDate("2028-02-28", "2028-02-28")).toBe("2028-02-29");
  });

  it("rejects dates that aren't YYYY-MM-DD", () => {
    expect(() => nextBusinessDate("5/12/2026", null)).toThrow(RangeError);
    expect(() => nextBusinessDate("2026-12-05", "2026-13-40")).toThrow(RangeError);
  });
});
