import { json, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** One order with its lines and totals (W5). */
export const GET = route("orders.get", async (req, ctx) => {
  const s = await sessionFor(req);
  const id = await idParam(ctx);
  return json(await inTenant(s.tenantId, (tx) => loadOrder(tx, s.outletId, id)));
});
