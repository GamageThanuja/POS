import { kdsRejectSchema } from "@pos/contracts/kds";
import { json, readJson, route } from "@/lib/server/http";
import { rejectLine } from "@/lib/server/kds/kds";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-KIT-15: reject a line with a reason before accepting. */
export const POST = route("kds.reject", async (req, ctx) => {
  const s = await sessionFor(req, "kds.use");
  const id = await idParam(ctx, "Kitchen card");
  const body = await readJson(req, kdsRejectSchema);
  await inTenant(s.tenantId, (tx) => rejectLine(tx, s, id, body));
  return json({ status: "ok" });
});
