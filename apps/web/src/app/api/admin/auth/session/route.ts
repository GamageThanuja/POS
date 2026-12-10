import { requireAdmin } from "@/lib/server/admin/session";
import { json, route } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** The back-office user and the CSRF token for changes. */
export const GET = route("admin.session", async (req) => {
  const a = await requireAdmin(req);
  return json({ user: a.user, csrfToken: a.csrfToken });
});
