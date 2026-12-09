import { kdsVersionSchema } from "@pos/contracts/kds";
import { json, readJson, route } from "@/lib/server/http";
import { recallTicket } from "@/lib/server/kds/kds";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-KIT-09: bring a completed card back within the recall window. */
export const POST = route("kds.recall", async (req, ctx) => {
  const s = await sessionFor(req, "kds.use");
  const id = await idParam(ctx, "Kitchen card");
  const body = await readJson(req, kdsVersionSchema);
  await inTenant(s.tenantId, (tx) => recallTicket(tx, s, id, body));
  return json({ status: "ok" });
});
