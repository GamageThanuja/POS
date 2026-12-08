import { linePriceSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { changeLinePrice } from "@/lib/server/pos/adjust";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-ORD-02: change a line's price (by default a manager approves it). */
export const POST = route("orders.line_price", async (req, ctx) => {
  const s = await sessionFor(req, "order.price_change");
  const id = await idParam(ctx);
  const body = await readJson(req, linePriceSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await changeLinePrice(tx, s, req, id, body);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
