import { kdsSoldOutSchema } from "@pos/contracts/kds";
import { json, readJson, route } from "@/lib/server/http";
import { setSoldOut } from "@/lib/server/kds/kds";
import { sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-KIT-08: mark an item sold out (or back in stock) from the kitchen. */
export const POST = route("kds.sold_out", async (req) => {
  const s = await sessionFor(req, "kds.sold_out");
  const body = await readJson(req, kdsSoldOutSchema);
  await inTenant(s.tenantId, (tx) => setSoldOut(tx, s, body));
  return json({ status: "ok" });
});
