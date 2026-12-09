import { kdsVersionSchema } from "@pos/contracts/kds";
import { json, readJson, route } from "@/lib/server/http";
import { finishTicket } from "@/lib/server/kds/kds";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Finish: all items done at once, the card moves to Ready. */
export const POST = route("kds.finish", async (req, ctx) => {
  const s = await sessionFor(req, "kds.use");
  const id = await idParam(ctx, "Kitchen card");
  const body = await readJson(req, kdsVersionSchema);
  await inTenant(s.tenantId, (tx) => finishTicket(tx, s, id, body));
  return json({ status: "ok" });
});
