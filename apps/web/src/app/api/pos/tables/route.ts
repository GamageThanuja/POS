import { json, route } from "@/lib/server/http";
import { sessionFor } from "@/lib/server/pos/guard";
import { loadFloor } from "@/lib/server/pos/tables";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** The floor plan: areas, tables with geometry, status and running totals (FR-TBL-01..-05). */
export const GET = route("pos.tables", async (req) => {
  const s = await sessionFor(req);
  return json({ areas: await inTenant(s.tenantId, (tx) => loadFloor(tx, s.outletId)) });
});
