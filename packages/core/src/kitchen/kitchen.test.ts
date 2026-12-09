import { describe, expect, it } from "vitest";
import {
  canRecall,
  cardTimer,
  itemTotals,
  orderKitchenStatus,
  ticketStatusAfter,
  unacceptedAlert,
} from "./kitchen";

/** Kitchen display rules (URS §7, W9; docs/plans/M6.md). */
const station = { amberAfterS: 600, redAfterS: 1200, unacceptedAlertS: 180 };
const t0 = Date.parse("2026-12-10T12:00:00Z");
const at = (s: number) => t0 + s * 1000;

describe("cardTimer (FR-KIT-04)", () => {
  it("amber after 10 minutes, red after 20", () => {
    expect(cardTimer(t0, at(599), station)).toEqual({ seconds: 599, level: "normal" });
    expect(cardTimer(t0, at(600), station)).toEqual({ seconds: 600, level: "amber" });
    expect(cardTimer(t0, at(1200), station)).toEqual({ seconds: 1200, level: "red" });
  });
  it("never counts below zero (clock skew)", () => {
    expect(cardTimer(t0, at(-5), station)).toEqual({ seconds: 0, level: "normal" });
  });
});

describe("unacceptedAlert (FR-KIT-14)", () => {
  it("a new card flashes after 3 minutes; accepted ones never", () => {
    expect(unacceptedAlert("new", t0, at(179), station.unacceptedAlertS)).toBe(false);
    expect(unacceptedAlert("new", t0, at(180), station.unacceptedAlertS)).toBe(true);
    expect(unacceptedAlert("cooking", t0, at(999), station.unacceptedAlertS)).toBe(false);
  });
});

describe("canRecall (FR-KIT-09)", () => {
  it("within the window only", () => {
    expect(canRecall(t0, at(30 * 60 - 1), 30)).toBe(true);
    expect(canRecall(t0, at(30 * 60), 30)).toBe(false);
    expect(canRecall(null, at(1), 30)).toBe(false);
  });
});

describe("ticketStatusAfter", () => {
  it("cooking goes ready when every live item is done; voided and rejected don't count", () => {
    expect(ticketStatusAfter("cooking", ["done", "pending"])).toBe("cooking");
    expect(ticketStatusAfter("cooking", ["done", "voided", "rejected"])).toBe("ready");
  });
  it("unticking an item on a ready card takes it back to cooking", () => {
    expect(ticketStatusAfter("ready", ["done", "pending"])).toBe("cooking");
    expect(ticketStatusAfter("ready", ["done"])).toBe("ready");
  });
  it("a card with nothing left to cook keeps its status; new and completed don't move", () => {
    expect(ticketStatusAfter("cooking", ["voided"])).toBe("cooking");
    expect(ticketStatusAfter("new", ["done"])).toBe("new");
    expect(ticketStatusAfter("completed", ["pending"])).toBe("completed");
  });
});

describe("itemTotals (FR-KIT-03)", () => {
  it("adds up items still to cook on new and cooking cards, most first", () => {
    const totals = itemTotals([
      {
        status: "new",
        lines: [
          { name: "Chicken Kottu", qtyMilli: 2000n, state: "pending" },
          { name: "Fish & Chips", qtyMilli: 1000n, state: "pending" },
        ],
      },
      {
        status: "cooking",
        lines: [
          { name: "Chicken Kottu", qtyMilli: 3000n, state: "pending" },
          { name: "Devilled Prawns", qtyMilli: 1000n, state: "done" },
          { name: "Watalappan", qtyMilli: 1000n, state: "voided" },
          { name: "Apple", qtyMilli: 1000n, state: "pending" },
        ],
      },
      { status: "ready", lines: [{ name: "Chicken Kottu", qtyMilli: 9000n, state: "pending" }] },
    ]);
    expect(totals).toEqual([
      { name: "Chicken Kottu", qtyMilli: 5000n },
      { name: "Apple", qtyMilli: 1000n },
      { name: "Fish & Chips", qtyMilli: 1000n },
    ]);
  });
});

describe("orderKitchenStatus (waiter side)", () => {
  it("the least advanced station wins; cancel and moved cards don't count", () => {
    expect(orderKitchenStatus([])).toBeNull();
    expect(orderKitchenStatus([{ kind: "cancel", status: "new" }])).toBeNull();
    expect(
      orderKitchenStatus([
        { kind: "new", status: "ready" },
        { kind: "addon", status: "new" },
      ]),
    ).toBe("new");
    expect(
      orderKitchenStatus([
        { kind: "new", status: "ready" },
        { kind: "new", status: "cooking" },
      ]),
    ).toBe("cooking");
    expect(
      orderKitchenStatus([
        { kind: "new", status: "ready" },
        { kind: "moved", status: "new" },
        { kind: "new", status: "completed" },
      ]),
    ).toBe("ready");
    expect(orderKitchenStatus([{ kind: "new", status: "completed" }])).toBe("served");
  });
});
