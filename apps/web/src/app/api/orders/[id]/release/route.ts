import { releaseSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { releaseTable } from "@/lib/server/pos/tables";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-TBL-10: free a table opened by mistake. */
export const POST = route("orders.release", async (req, ctx) => {
  const s = await sessionFor(req, "table.manage");
  const id = await idParam(ctx);
  const body = await readJson(req, releaseSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await releaseTable(tx, s, id, body.version);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
