import { json, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { approveQr } from "@/lib/server/pos/qr";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** A waiter approves a guest's QR order: it goes to the kitchen (decision D2). */
export const POST = route("pos.qr.approve", async (req, ctx) => {
  const s = await sessionFor(req, "order.take");
  const id = await idParam(ctx, "QR order");
  await inTenant(s.tenantId, (tx) => approveQr(tx, s, id));
  return json({ ok: true });
});
