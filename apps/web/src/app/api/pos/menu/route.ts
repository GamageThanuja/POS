import { json, route } from "@/lib/server/http";
import { sessionFor } from "@/lib/server/pos/guard";
import { loadMenu } from "@/lib/server/pos/menu";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** W5 menu, payment methods and the totals config for the order screen (FR-ORD-01, -04, -10). */
export const GET = route("pos.menu", async (req) => {
  const s = await sessionFor(req);
  return json(await inTenant(s.tenantId, (tx) => loadMenu(tx, s.outletId)));
});
