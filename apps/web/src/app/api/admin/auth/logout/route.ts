import { BO_SESSION_COOKIE } from "@pos/contracts/auth";
import { adminLogout, requireAdmin } from "@/lib/server/admin/session";
import { clearCookie } from "@/lib/server/cookies";
import { json, route } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const POST = route("admin.logout", async (req) => {
  await adminLogout(await requireAdmin(req));
  const res = json({ ok: true });
  clearCookie(res, BO_SESSION_COOKIE);
  return res;
});
