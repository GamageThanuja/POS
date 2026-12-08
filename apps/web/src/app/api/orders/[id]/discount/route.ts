import { discountSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { applyDiscount } from "@/lib/server/pos/adjust";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-PRM-03: line or bill discount; above the role's limit a manager approves it (W6). */
export const POST = route("orders.discount", async (req, ctx) => {
  const s = await sessionFor(req, "order.discount");
  const id = await idParam(ctx);
  const body = await readJson(req, discountSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await applyDiscount(tx, s, req, id, body);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
