import { addLinesSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { addLines, loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Sends another round to the kitchen (FR-ORD-03). */
export const POST = route("orders.add_lines", async (req, ctx) => {
  const s = await sessionFor(req, "order.take");
  const id = await idParam(ctx);
  const body = await readJson(req, addLinesSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await addLines(tx, s, id, body, req);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
