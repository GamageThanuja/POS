import { json, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadReceipt } from "@/lib/server/pos/pay";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** A bill as printed: a split part before payment, or a paid bill. */
export const GET = route("bills.get", async (req, ctx) => {
  const s = await sessionFor(req);
  const id = await idParam(ctx, "Bill");
  return json(await inTenant(s.tenantId, (tx) => loadReceipt(tx, s.outletId, id)));
});
