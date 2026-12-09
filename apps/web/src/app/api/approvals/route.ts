import { approvalGrantSchema, approvalRequestSchema } from "@pos/contracts/auth";
import { canGivePin, requiredApproval } from "@pos/core/auth";
import { randomToken, sha256 } from "@pos/security/tokens";
import { sql } from "drizzle-orm";
import { writeAudit } from "@/lib/server/audit";
import { approvalHash } from "@/lib/server/auth/approvals";
import { isPermission, loadMatrix, toCheckContext } from "@/lib/server/auth/permissions";
import { checkPin } from "@/lib/server/auth/pin";
import { auditActor, requireSession } from "@/lib/server/auth/session";
import { badRequest, HttpError, json, readJson, route } from "@/lib/server/http";
import { getAuthSettings } from "@/lib/server/settings";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/**
 * W6 manager approval (FR-USR-05, -06): a manager enters their PIN on the
 * requesting device. The grant is a single-use token bound to the exact action.
 */
export const POST = route("approvals.create", async (req) => {
  const s = await requireSession(req);
  const body = await readJson(req, approvalRequestSchema);
  const permission = body.permission;
  if (!isPermission(permission)) throw badRequest("Unknown permission");
  const binding = {
    permission,
    subjectType: body.subjectType,
    subjectId: body.subjectId,
    context: body.context,
    payload: body.payload,
  };
  const ctx = toCheckContext(body.context);

  if (!rateLimit(`pin:${clientIp(req)}`, 60, 60_000))
    throw new HttpError(429, "rate_limited", "Too many attempts. Wait a minute.");
  const matrix = await inTenant(s.tenantId, (tx) => loadMatrix(tx));
  const needed = requiredApproval(matrix, s.user.role, permission, ctx);
  if (needed === "allow") throw new HttpError(409, "conflict", "No approval is needed for this.");
  if (needed === "deny")
    throw new HttpError(403, "forbidden", "Your role can't do this, even with approval.");

  const approver = await checkPin(
    { id: s.device.id, tenantId: s.tenantId, outletId: s.outletId },
    body.pin,
    "approval",
    {
      requestId: s.requestId,
      actingUserId: s.user.id,
      // A PIN that can't approve this is answered like a wrong one: no "whose PIN" oracle,
      // and it counts towards the lockout (review fix 1).
      // Voids and returns: a manager or the owner may confirm with their own PIN
      // (owner decision 2026-12-09); anything else needs someone else's.
      accept: (u) => canGivePin(matrix, u, s.user, permission, ctx),
      refusal: {
        status: 401,
        code: "wrong_pin",
        message: "Wrong PIN, or this person can't approve this.",
      },
    },
  );
  const token = randomToken();
  const grant = await inTenant(s.tenantId, async (tx) => {
    const reason = { code: body.reasonCode, note: body.reasonNote ?? null };
    const settings = await getAuthSettings(tx, s.outletId);
    const [row] = await tx.execute<{ id: string; expires_at: Date | string }>(sql`
      insert into approvals (tenant_id, outlet_id, permission, subject_type, subject_id, payload_hash,
                             requested_by, approved_by, device_id, reason_code, reason_note, token_hash,
                             status, expires_at, created_by, updated_by)
      values (${s.tenantId}, ${s.outletId}, ${permission}, ${body.subjectType}, ${body.subjectId},
              ${approvalHash(binding)}, ${s.user.id}, ${approver.id}, ${s.device.id}, ${reason.code},
              ${reason.note}, ${sha256(token)}, 'approved',
              now() + make_interval(secs => ${settings.approvalTtlSeconds}), ${s.user.id}, ${approver.id})
      returning id, expires_at`);
    await writeAudit(tx, auditActor(s), {
      action: "approval.granted",
      entityType: body.subjectType,
      entityId: body.subjectId,
      approverId: approver.id,
      after: { approvalId: row!.id, permission, context: body.context, reason },
    });
    return { expiresAt: new Date(row!.expires_at).toISOString() };
  });
  return json(
    approvalGrantSchema.parse({
      approvalToken: token,
      approver: { id: approver.id, name: approver.name },
      expiresAt: grant.expiresAt,
    }),
    { status: 201 },
  );
});
