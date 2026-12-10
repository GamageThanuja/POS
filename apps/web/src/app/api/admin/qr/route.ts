import { adminQrSettingsSchema } from "@pos/contracts/qr";
import { loadQrPage, saveQrSettings } from "@/lib/server/admin/qr";
import { requireAdmin } from "@/lib/server/admin/session";
import { json, readJson, route } from "@/lib/server/http";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Every table's QR card and the outlet's QR switches (FR-QR-01). */
export const GET = route("admin.qr", async (req) => {
  const a = await requireAdmin(req);
  return json(await inTenant(a.tenantId, (tx) => loadQrPage(tx, a)));
});

export const POST = route("admin.qr.settings", async (req) => {
  const a = await requireAdmin(req);
  const body = await readJson(req, adminQrSettingsSchema);
  await inTenant(a.tenantId, (tx) => saveQrSettings(tx, a, body));
  return json({ ok: true });
});
