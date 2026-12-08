import { splitSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { splitOrder } from "@/lib/server/pos/bills";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-BIL-02, -03: split by items or equally; each part is paid on its own. */
export const POST = route("orders.split", async (req, ctx) => {
  const s = await sessionFor(req, "bill.split");
  const id = await idParam(ctx);
  const body = await readJson(req, splitSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await splitOrder(tx, s, id, body);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
