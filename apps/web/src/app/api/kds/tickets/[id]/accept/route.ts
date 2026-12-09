import { kdsAcceptSchema } from "@pos/contracts/kds";
import { json, readJson, route } from "@/lib/server/http";
import { acceptTicket } from "@/lib/server/kds/kds";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-KIT-13: accept a new card with an optional estimate. */
export const POST = route("kds.accept", async (req, ctx) => {
  const s = await sessionFor(req, "kds.use");
  const id = await idParam(ctx, "Kitchen card");
  const body = await readJson(req, kdsAcceptSchema);
  await inTenant(s.tenantId, (tx) => acceptTicket(tx, s, id, body));
  return json({ status: "ok" });
});
