import "server-only";
import type { ApprovalContext } from "@pos/contracts/auth";
import { canonicalJson } from "@pos/core/canonical";
import type { Transaction } from "@pos/db";
import { sha256 } from "@pos/security/tokens";
import { sql } from "drizzle-orm";
import { HttpError } from "../http";
import type { SessionCtx } from "./session";

/**
 * Inline manager approvals (FR-USR-05, -06; W6; docs/plans/M2.md §1). A grant
 * is bound to sha256 of the canonical action; the action recomputes the hash
 * from its own request, so a token approves exactly one action, once, for the
 * user and device that asked.
 */
export interface ApprovalBinding {
  permission: string;
  subjectType: string;
  subjectId: string | null;
  context: ApprovalContext;
  payload: unknown;
}

export function approvalHash(b: ApprovalBinding): Buffer {
  return sha256(
    canonicalJson({
      permission: b.permission,
      subjectType: b.subjectType,
      subjectId: b.subjectId,
      context: b.context,
      payload: b.payload ?? null,
    }),
  );
}

/** Marks the grant used and returns the approver; 403 approval_invalid otherwise. */
export async function consumeApproval(
  tx: Transaction,
  session: SessionCtx,
  token: string,
  binding: ApprovalBinding,
): Promise<string> {
  const rows = await tx.execute<{ approved_by: string }>(sql`
    update approvals
    set status = 'used', used_at = now(), updated_at = now(), updated_by = ${session.user.id}
    where token_hash = ${sha256(token)}
      and status = 'approved'
      and expires_at > now()
      and payload_hash = ${approvalHash(binding)}
      and requested_by = ${session.user.id}
      and device_id = ${session.device.id}
    returning approved_by`);
  const row = rows[0];
  if (!row) {
    throw new HttpError(
      403,
      "approval_invalid",
      "This approval has expired, was already used or was for another action. Ask again.",
    );
  }
  return row.approved_by;
}
