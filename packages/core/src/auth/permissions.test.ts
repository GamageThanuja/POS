import { describe, expect, it } from "vitest";
import {
  ALWAYS_PIN,
  DEFAULT_MATRIX as M,
  PERMISSIONS,
  ROLES,
  canApprove,
  canGivePin,
  checkPermission,
  requiredApproval,
} from "./permissions";

describe("W18 matrix", () => {
  it("discount without approval: waiter 5%, cashier 10%, manager any", () => {
    expect(checkPermission(M, "waiter", "order.discount", { percent: "5" })).toBe("allow");
    expect(checkPermission(M, "waiter", "order.discount", { percent: "10" })).toBe("approval");
    expect(checkPermission(M, "cashier", "order.discount", { percent: "10" })).toBe("allow");
    expect(checkPermission(M, "cashier", "order.discount", { percent: "10.5" })).toBe("approval");
    expect(checkPermission(M, "manager", "order.discount", { percent: "100" })).toBe("allow");
    expect(checkPermission(M, "kitchen", "order.discount", { percent: "1" })).toBe("deny");
  });

  it("open items: waiter up to Rs. 2,000, cashier up to Rs. 5,000 (W5c)", () => {
    expect(checkPermission(M, "waiter", "order.open_item", { amountMinor: 200_000n })).toBe(
      "allow",
    );
    expect(checkPermission(M, "waiter", "order.open_item", { amountMinor: 200_001n })).toBe(
      "approval",
    );
    expect(checkPermission(M, "cashier", "order.open_item", { amountMinor: 320_000n })).toBe(
      "allow",
    );
    expect(checkPermission(M, "cashier", "order.open_item", { amountMinor: 500_100n })).toBe(
      "approval",
    );
    // Fails closed without the amount (review M1 #7).
    expect(checkPermission(M, "cashier", "order.open_item")).toBe("approval");
    expect(checkPermission(M, "cashier", "order.discount")).toBe("approval");
  });

  it("void after sending: waiter/cashier PIN, manager yes", () => {
    expect(checkPermission(M, "waiter", "order.void_line")).toBe("approval");
    expect(checkPermission(M, "cashier", "order.void_line")).toBe("approval");
    expect(checkPermission(M, "manager", "order.void_line")).toBe("allow");
  });

  it("acceptance test: a waiter cannot open the drawer, give a big discount or run Z", () => {
    expect(checkPermission(M, "waiter", "drawer.no_sale")).toBe("deny");
    expect(checkPermission(M, "waiter", "order.discount", { percent: "20" })).toBe("approval");
    expect(checkPermission(M, "waiter", "report.z")).toBe("deny");
  });

  it("cash: cashier drop/payout with PIN, pay-in allowed; Z manager only", () => {
    expect(checkPermission(M, "cashier", "cash.drop")).toBe("approval");
    expect(checkPermission(M, "cashier", "cash.payout")).toBe("approval");
    expect(checkPermission(M, "cashier", "cash.pay_in")).toBe("allow");
    expect(checkPermission(M, "cashier", "report.z")).toBe("deny");
    expect(checkPermission(M, "manager", "report.z")).toBe("allow");
  });

  it("kitchen screen: kitchen and manager", () => {
    expect(checkPermission(M, "kitchen", "kds.use")).toBe("allow");
    expect(checkPermission(M, "manager", "kds.use")).toBe("allow");
    expect(checkPermission(M, "waiter", "kds.use")).toBe("deny");
  });

  it("owner may do everything; manager everything but user management", () => {
    for (const p of PERMISSIONS) expect(checkPermission(M, "owner", p)).toBe("allow");
    expect(checkPermission(M, "manager", "user.manage")).toBe("deny");
    expect(ROLES).toContain("kitchen");
  });

  it("an explicit deny rule denies", () => {
    expect(
      checkPermission({ ...M, waiter: { "order.take": { mode: "deny" } } }, "waiter", "order.take"),
    ).toBe("deny");
  });
});

describe("canApprove", () => {
  it("only roles allowed outright can approve, within their limits", () => {
    expect(canApprove(M, "manager", "order.void_line")).toBe(true);
    expect(canApprove(M, "cashier", "order.void_line")).toBe(false);
    expect(canApprove(M, "cashier", "order.discount", { percent: "10" })).toBe(true);
    expect(canApprove(M, "cashier", "order.discount", { percent: "15" })).toBe(false);
    expect(canApprove(M, "owner", "report.z")).toBe(true);
  });
});

describe("PIN for every void and return (owner decision 2026-12-09)", () => {
  const manager = { id: "m1", role: "manager" as const };
  const owner = { id: "o1", role: "owner" as const };
  const cashier = { id: "c1", role: "cashier" as const };

  it("voids and returns need a PIN even for a manager or the owner", () => {
    for (const p of ALWAYS_PIN) {
      expect(requiredApproval(M, "manager", p)).toBe("approval");
      expect(requiredApproval(M, "owner", p)).toBe("approval");
      expect(requiredApproval(M, "cashier", p)).toBe("approval");
    }
    expect(requiredApproval(M, "waiter", "bill.refund")).toBe("deny");
    expect(requiredApproval(M, "manager", "order.discount", { percent: "50" })).toBe("allow");
    expect(requiredApproval(M, "cashier", "order.discount", { percent: "50" })).toBe("approval");
  });

  it("a manager or the owner may confirm their own void or return; a cashier may not", () => {
    expect(canGivePin(M, manager, manager, "order.void_order")).toBe(true);
    expect(canGivePin(M, owner, owner, "bill.refund")).toBe(true);
    expect(canGivePin(M, manager, cashier, "bill.refund")).toBe(true);
    expect(canGivePin(M, cashier, cashier, "bill.refund")).toBe(false);
  });

  it("other approvals still need someone else", () => {
    expect(canGivePin(M, manager, manager, "order.discount", { percent: "50" })).toBe(false);
    expect(canGivePin(M, manager, cashier, "order.discount", { percent: "50" })).toBe(true);
  });
});
