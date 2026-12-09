import { toRatio } from "../money/decimal";

/**
 * Role permissions (URS §3, FR-USR-04..-06). The W18 matrix is the default;
 * Phase 2 edits it in the back office (stored in role_permissions).
 * Every check runs on the server.
 */

export const ROLES = ["owner", "manager", "cashier", "waiter", "kitchen"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "order.take", // take orders and send to kitchen (W18)
  "order.price_change", // change a line price (FR-ORD-02)
  "order.open_item", // FR-ORD-23 (limit: price)
  "order.void_line", // void after sending (FR-USR-06)
  "order.void_order", // W5b "Void order (manager PIN)"
  "order.discount", // manual discounts (limit: percent), FR-PRM-03
  "order.price_list", // choose a price list on the order
  "table.manage", // open, transfer, merge, move items, release
  "reservation.manage", // FR-RES-04
  "bill.prebill", // print a pre-bill (waiters: once)
  "bill.prebill_reprint",
  "bill.split",
  "payment.take",
  "bill.reprint_paid", // FR-USR-06
  "bill.reopen", // FR-USR-06
  "bill.refund", // FR-USR-06
  "drawer.no_sale", // FR-USR-06
  "shift.open_close", // own shift
  "shift.close_difference", // difference above the limit (FR-CSH-07)
  "cash.pay_in",
  "cash.drop", // FR-USR-06
  "cash.payout", // FR-USR-06
  "report.x",
  "report.z",
  "kds.use",
  "kds.sold_out", // FR-KIT-08
  "device.approve", // device pairing (prompt §5.2)
  "user.manage",
  "backoffice.reports", // Phase 2
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type Mode = "allow" | "approval" | "deny";

export interface Rule {
  mode: Mode;
  /** With mode "allow": allowed up to this percent; above it needs approval. */
  limitPercent?: string;
  /** With mode "allow": allowed up to this amount; above it needs approval. */
  limitMinor?: bigint;
}

export type Matrix = Record<Exclude<Role, "owner">, Partial<Record<Permission, Rule>>>;

const allow: Rule = { mode: "allow" };
const approval: Rule = { mode: "approval" };

/** Defaults from W18 and URS §3 (FR-USR-06 lists the approval-by-default actions). */
export const DEFAULT_MATRIX: Matrix = {
  manager: Object.fromEntries(
    PERMISSIONS.filter((p) => p !== "user.manage").map((p) => [p, allow]),
  ) as Partial<Record<Permission, Rule>>,
  cashier: {
    "order.take": allow,
    "order.price_change": approval,
    "order.open_item": { mode: "allow", limitMinor: 500_000n },
    "order.void_line": approval,
    "order.void_order": approval,
    "order.discount": { mode: "allow", limitPercent: "10" },
    "order.price_list": allow,
    "table.manage": allow,
    "reservation.manage": allow,
    "bill.prebill": allow,
    "bill.prebill_reprint": allow,
    "bill.split": allow,
    "payment.take": allow,
    "bill.reprint_paid": approval,
    "bill.reopen": approval,
    "bill.refund": approval,
    "drawer.no_sale": approval,
    "shift.open_close": allow,
    "shift.close_difference": approval,
    "cash.pay_in": allow,
    "cash.drop": approval,
    "cash.payout": approval,
    "report.x": allow,
  },
  waiter: {
    "order.take": allow,
    "order.price_change": approval,
    "order.open_item": { mode: "allow", limitMinor: 200_000n },
    "order.void_line": approval,
    "order.void_order": approval,
    "order.discount": { mode: "allow", limitPercent: "5" },
    "table.manage": allow,
    "reservation.manage": allow,
    "bill.prebill": allow,
    "bill.prebill_reprint": approval,
    "bill.split": allow,
  },
  kitchen: {
    "kds.use": allow,
    "kds.sold_out": allow,
  },
};

export interface CheckContext {
  /** Discount percent asked for. */
  percent?: string;
  /** Amount asked for (open item price, etc.). */
  amountMinor?: bigint;
}

export type Decision = "allow" | "approval" | "deny";

/**
 * allow → do it; approval → ask a manager PIN (FR-USR-05); deny → refuse.
 * The owner may do everything (URS §3).
 */
export function checkPermission(
  matrix: Matrix,
  role: Role,
  permission: Permission,
  ctx: CheckContext = {},
): Decision {
  if (role === "owner") return "allow";
  const rule = matrix[role][permission];
  if (!rule || rule.mode === "deny") return "deny";
  if (rule.mode === "approval") return "approval";
  // A limited rule fails closed: without the value to compare, a manager must approve.
  // Amount discounts are converted to a percent of their base by the caller.
  if (rule.limitPercent !== undefined) {
    if (ctx.percent === undefined) return "approval";
    const asked = toRatio(ctx.percent);
    const limit = toRatio(rule.limitPercent);
    if (asked.num * limit.den > limit.num * asked.den) return "approval";
  }
  if (rule.limitMinor !== undefined) {
    if (ctx.amountMinor === undefined || ctx.amountMinor > rule.limitMinor) return "approval";
  }
  return "allow";
}

/** An approver must be allowed to do the action outright, within their own limits. */
export function canApprove(
  matrix: Matrix,
  approverRole: Role,
  permission: Permission,
  ctx: CheckContext = {},
): boolean {
  return checkPermission(matrix, approverRole, permission, ctx) === "allow";
}

/**
 * Owner decision 2026-12-09: every void and every return (refund) asks for a
 * manager PIN, even when a manager or the owner is logged in; they may type
 * their own PIN to confirm (FR-USR-06, URS §11).
 */
export const ALWAYS_PIN: readonly Permission[] = [
  "order.void_line",
  "order.void_order",
  "bill.refund",
];

/** The decision for a request: checkPermission, with ALWAYS_PIN actions always asking for a PIN. */
export function requiredApproval(
  matrix: Matrix,
  role: Role,
  permission: Permission,
  ctx: CheckContext = {},
): Decision {
  const decision = checkPermission(matrix, role, permission, ctx);
  return decision === "allow" && ALWAYS_PIN.includes(permission) ? "approval" : decision;
}

/**
 * May `approver` give the PIN for `requester`'s action? They must be allowed
 * to do it outright; only for ALWAYS_PIN actions may they be the requester.
 */
export function canGivePin(
  matrix: Matrix,
  approver: { id: string; role: Role },
  requester: { id: string; role: Role },
  permission: Permission,
  ctx: CheckContext = {},
): boolean {
  if (!canApprove(matrix, approver.role, permission, ctx)) return false;
  return approver.id !== requester.id || ALWAYS_PIN.includes(permission);
}
