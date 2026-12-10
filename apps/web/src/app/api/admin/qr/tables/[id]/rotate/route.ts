import { rotateTableQr } from "@/lib/server/admin/qr";
import { requireAdmin } from "@/lib/server/admin/session";
import { json, route } from "@/lib/server/http";
import { idParam } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** A new QR for the table; its printed card stops working. */
export const POST = route("admin.qr.rotate", async (req, ctx) => {
  const a = await requireAdmin(req);
  const id = await idParam(ctx, "Table");
  await inTenant(a.tenantId, (tx) => rotateTableQr(tx, a, id));
  return json({ ok: true });
});
