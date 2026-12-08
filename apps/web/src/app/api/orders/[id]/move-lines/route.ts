import { moveLinesSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { moveLines } from "@/lib/server/pos/tables";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-TBL-08: move lines to another table. Returns this order (it may be merged if it is now empty). */
export const POST = route("orders.move-lines", async (req, ctx) => {
  const s = await sessionFor(req, "table.manage");
  const id = await idParam(ctx);
  const body = await readJson(req, moveLinesSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      const left = await moveLines(tx, s, id, body);
      return loadOrder(tx, s.outletId, left);
    }),
  );
});
