import { describe, expect, it } from "vitest";
import { guestKitchenStatus, guestLineAmount, qrOrderStatus } from "./qr";

describe("QR ordering rules (P2-QR, decision D2)", () => {
  it("the first QR order of a seating waits for the waiter; later ones go straight through", () => {
    expect(qrOrderStatus({ approveEveryRound: false, approvedBefore: false })).toBe("pending");
    expect(qrOrderStatus({ approveEveryRound: false, approvedBefore: true })).toBe("queued");
    expect(qrOrderStatus({ approveEveryRound: true, approvedBefore: true })).toBe("pending");
  });

  it("maps the kitchen card to what the guest sees", () => {
    expect(guestKitchenStatus(null, false)).toBeNull();
    expect(guestKitchenStatus("new", false)).toBe("ordered");
    expect(guestKitchenStatus("cooking", false)).toBe("preparing");
    expect(guestKitchenStatus("cooking", true)).toBe("ready");
    expect(guestKitchenStatus("ready", false)).toBe("ready");
    expect(guestKitchenStatus("completed", true)).toBe("served");
  });

  it("prices a line like the totals engine (half-up to the cent)", () => {
    expect(guestLineAmount(125_000n, "2")).toBe(250_000n);
    expect(guestLineAmount(333n, "0.5")).toBe(167n);
  });
});
