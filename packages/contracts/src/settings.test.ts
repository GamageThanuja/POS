import { describe, expect, it } from "vitest";
import { parseSetting, settingsSchemas } from "./settings";

describe("settings schemas", () => {
  it("parses valid settings", () => {
    expect(parseSetting("service_charge", { ratePercent: "10", orderTypes: ["dine_in"] })).toEqual({
      ratePercent: "10",
      orderTypes: ["dine_in"],
    });
    expect(parseSetting("posting", { mode: "per_day" }).mode).toBe("per_day");
  });

  it("rejects floats for money and unknown order types", () => {
    expect(() => parseSetting("rounding", { incrementMinor: 1.5 })).toThrow();
    expect(() =>
      parseSetting("service_charge", { ratePercent: "10", orderTypes: ["qr"] }),
    ).toThrow();
    expect(() => parseSetting("cash", { defaultFloatMinor: "-1" })).toThrow();
  });

  it("covers every key the seed writes", () => {
    expect(Object.keys(settingsSchemas).sort()).toEqual(
      [
        "auth",
        "billing",
        "booking",
        "cash",
        "delivery",
        "features",
        "kds",
        "open_items",
        "ordering",
        "posting",
        "qr",
        "quick_cash",
        "reasons",
        "rounding",
        "service_charge",
      ].sort(),
    );
  });
});
