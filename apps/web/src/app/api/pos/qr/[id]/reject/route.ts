import { qrRejectSchema } from "@pos/contracts/qr";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { rejectQr } from "@/lib/server/pos/qr";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** A waiter turns a guest's QR order down, with the reason the guest sees. */
export const POST = route("pos.qr.reject", async (req, ctx) => {
  const s = await sessionFor(req, "order.take");
  const id = await idParam(ctx, "QR order");
  const { reason } = await readJson(req, qrRejectSchema);
  await inTenant(s.tenantId, (tx) => rejectQr(tx, s, id, reason));
  return json({ ok: true });
});
