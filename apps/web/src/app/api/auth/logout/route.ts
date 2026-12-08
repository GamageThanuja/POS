import { logoutSchema, SESSION_COOKIE } from "@pos/contracts/auth";
import { sql } from "drizzle-orm";
import { writeAudit } from "@/lib/server/audit";
import { auditActor, requireSession } from "@/lib/server/auth/session";
import { clearCookie } from "@/lib/server/cookies";
import { json, readJson, route } from "@/lib/server/http";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Lock / log out, by hand or after the idle time (FR-USR-02). The device stays paired. */
export const POST = route("auth.logout", async (req) => {
  const s = await requireSession(req);
  const { reason } = await readJson(req, logoutSchema);
  await inTenant(s.tenantId, async (tx) => {
    await tx.execute(sql`
      update sessions set revoked_at = now(), updated_at = now(), updated_by = ${s.user.id}
      where id = ${s.sessionId} and revoked_at is null`);
    await writeAudit(tx, auditActor(s), {
      action: "auth.logout",
      entityType: "session",
      entityId: s.sessionId,
      after: { reason },
    });
  });
  const res = json({ ok: true });
  clearCookie(res, SESSION_COOKIE);
  return res;
});
