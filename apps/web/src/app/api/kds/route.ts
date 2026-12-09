import { json, route } from "@/lib/server/http";
import { loadKds } from "@/lib/server/kds/kds";
import { sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";
import { z } from "zod";

export const dynamic = "force-dynamic";

const stationParam = z.uuid().nullable();

/** One station's kitchen screen (W9; FR-KIT-02, -03). ?station= picks the station. */
export const GET = route("kds.view", async (req) => {
  const s = await sessionFor(req, "kds.use");
  const parsed = stationParam.safeParse(new URL(req.url).searchParams.get("station"));
  const station = parsed.success ? parsed.data : null;
  return json(await inTenant(s.tenantId, (tx) => loadKds(tx, s, station)));
});
