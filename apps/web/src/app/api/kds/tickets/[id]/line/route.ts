import { kdsLineSchema } from "@pos/contracts/kds";
import { json, readJson, route } from "@/lib/server/http";
import { tickLine } from "@/lib/server/kds/kds";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Tick an item done (or undo); the card goes Ready when every item is done. */
export const POST = route("kds.line", async (req, ctx) => {
  const s = await sessionFor(req, "kds.use");
  const id = await idParam(ctx, "Kitchen card");
  const body = await readJson(req, kdsLineSchema);
  await inTenant(s.tenantId, (tx) => tickLine(tx, s, id, body));
  return json({ status: "ok" });
});
