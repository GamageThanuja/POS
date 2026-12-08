import { mergeTablesSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { mergeTables } from "@/lib/server/pos/tables";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-TBL-09: join other tables (and their orders) to this order. */
export const POST = route("orders.merge-tables", async (req, ctx) => {
  const s = await sessionFor(req, "table.manage");
  const id = await idParam(ctx);
  const body = await readJson(req, mergeTablesSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await mergeTables(tx, s, id, body);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
