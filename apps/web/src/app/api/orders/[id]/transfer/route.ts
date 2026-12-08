import { transferSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { transferOrder } from "@/lib/server/pos/tables";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-TBL-07: move the order to another table (an occupied one absorbs it). Returns the order now holding the lines. */
export const POST = route("orders.transfer", async (req, ctx) => {
  const s = await sessionFor(req, "table.manage");
  const id = await idParam(ctx);
  const body = await readJson(req, transferSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      return loadOrder(tx, s.outletId, await transferOrder(tx, s, id, body));
    }),
  );
});
