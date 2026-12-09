import "server-only";
import { APPROVAL_HEADER } from "@pos/contracts/auth";
import type { ApprovalContext } from "@pos/contracts/auth";
import {
  PERMISSIONS,
  requiredApproval,
  ROLES,
  type CheckContext,
  type Matrix,
  type Mode,
  type Permission,
  type Role,
  type Rule,
} from "@pos/core/auth";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { HttpError } from "../http";
import { consumeApproval, type ApprovalBinding } from "./approvals";
import type { SessionCtx } from "./session";

/**
 * Server-side permissions (FR-USR-04..-06, CLAUDE.md rule 13): the tenant's
 * W18 matrix from role_permissions, evaluated by @pos/core on every request.
 */

export function isPermission(p: string): p is Permission {
  return (PERMISSIONS as readonly string[]).includes(p);
}

export async function loadMatrix(tx: Transaction): Promise<Matrix> {
  const rows = await tx.execute<{
    role: Role;
    permission: string;
    mode: Mode;
    limit_percent: string | null;
    limit_minor: string | null;
  }>(sql`
    select r.code as role, rp.permission, rp.mode, rp.limit_percent::text, rp.limit_minor::text
    from role_permissions rp join roles r on r.id = rp.role_id`);
  const matrix: Matrix = { manager: {}, cashier: {}, waiter: {}, kitchen: {} };
  for (const r of rows) {
    if (r.role === "owner" || !ROLES.includes(r.role) || !isPermission(r.permission)) continue;
    const rule: Rule = { mode: r.mode };
    if (r.limit_percent !== null) rule.limitPercent = r.limit_percent;
    if (r.limit_minor !== null) rule.limitMinor = BigInt(r.limit_minor);
    matrix[r.role][r.permission] = rule;
  }
  return matrix;
}

export function toCheckContext(c: ApprovalContext): CheckContext {
  return {
    ...(c.percent !== undefined ? { percent: c.percent } : {}),
    ...(c.amountMinor !== undefined ? { amountMinor: BigInt(c.amountMinor) } : {}),
  };
}

export interface Authorized {
  /** Set when a manager approved the action (FR-USR-05): record it on the audit row. */
  approverId: string | null;
}

/**
 * allow → proceed; deny → 403 forbidden; needs approval → 403
 * approval_required unless the request carries a valid single-use token for
 * exactly this action, which is consumed in `tx`.
 */
export async function authorize(
  tx: Transaction,
  session: SessionCtx,
  req: Request,
  binding: ApprovalBinding & { permission: Permission },
): Promise<Authorized> {
  const matrix = await loadMatrix(tx);
  // Voids and returns always ask for a PIN (owner decision 2026-12-09).
  const decision = requiredApproval(
    matrix,
    session.user.role,
    binding.permission,
    toCheckContext(binding.context),
  );
  if (decision === "allow") return { approverId: null };
  if (decision === "deny") throw new HttpError(403, "forbidden", "Your role can't do this.");
  const token = req.headers.get(APPROVAL_HEADER);
  if (!token) {
    throw new HttpError(403, "approval_required", "A manager needs to approve this.", {
      permission: binding.permission,
    });
  }
  const approverId = await consumeApproval(tx, session, token, binding);
  return { approverId };
}
