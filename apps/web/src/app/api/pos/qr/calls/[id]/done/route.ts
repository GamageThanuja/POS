import { json, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { finishCall } from "@/lib/server/pos/qr";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Call waiter / Ask for the bill answered (FR-QR-07). */
export const POST = route("pos.qr.call_done", async (req, ctx) => {
  const s = await sessionFor(req, "order.take");
  const id = await idParam(ctx, "Call");
  await inTenant(s.tenantId, (tx) => finishCall(tx, s, id));
  return json({ ok: true });
});
