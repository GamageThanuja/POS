import { unsplitSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { unsplitOrder } from "@/lib/server/pos/bills";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Undo a split while no part is paid. */
export const POST = route("orders.unsplit", async (req, ctx) => {
  const s = await sessionFor(req, "bill.split");
  const id = await idParam(ctx);
  const body = await readJson(req, unsplitSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      await unsplitOrder(tx, s, id, body.version);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
