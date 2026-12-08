import { priceListSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { setPriceList } from "@/lib/server/pos/adjust";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-PRM-01: pick the order's price list; the lines are repriced. */
export const POST = route("orders.price_list", async (req, ctx) => {
  const s = await sessionFor(req, "order.price_list");
  const id = await idParam(ctx);
  const body = await readJson(req, priceListSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await setPriceList(tx, s, req, id, body);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
