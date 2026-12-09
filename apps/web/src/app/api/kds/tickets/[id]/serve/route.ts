import { kdsVersionSchema } from "@pos/contracts/kds";
import { json, readJson, route } from "@/lib/server/http";
import { serveTicket } from "@/lib/server/kds/kds";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Served: Ready → Completed; OK clears a CANCEL or MOVED notice. */
export const POST = route("kds.serve", async (req, ctx) => {
  const s = await sessionFor(req, "kds.use");
  const id = await idParam(ctx, "Kitchen card");
  const body = await readJson(req, kdsVersionSchema);
  await inTenant(s.tenantId, (tx) => serveTicket(tx, s, id, body));
  return json({ status: "ok" });
});
