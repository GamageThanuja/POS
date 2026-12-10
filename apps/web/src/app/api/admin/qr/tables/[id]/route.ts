import { adminQrTableSchema } from "@pos/contracts/qr";
import { setTableQr } from "@/lib/server/admin/qr";
import { requireAdmin } from "@/lib/server/admin/session";
import { json, readJson, route } from "@/lib/server/http";
import { idParam } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** QR ordering on or off for one table. */
export const POST = route("admin.qr.table", async (req, ctx) => {
  const a = await requireAdmin(req);
  const id = await idParam(ctx, "Table");
  const body = await readJson(req, adminQrTableSchema);
  await inTenant(a.tenantId, (tx) => setTableQr(tx, a, id, body.qrEnabled));
  return json({ ok: true });
});
