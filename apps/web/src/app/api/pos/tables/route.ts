import type { PosArea } from "@pos/contracts/pos";
import { sql } from "drizzle-orm";
import { json, route } from "@/lib/server/http";
import { sessionFor } from "@/lib/server/pos/guard";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Areas and tables with their status, for choosing a dine-in table (URS §4; no floor plan yet). */
export const GET = route("pos.tables", async (req) => {
  const s = await sessionFor(req);
  const rows = await inTenant(s.tenantId, (tx) =>
    tx.execute<{
      area_id: string;
      area_name: string;
      id: string;
      name: string;
      seats: number;
      status: "free" | "occupied" | "bill_printed";
      current_order_id: string | null;
    }>(sql`
      select a.id as area_id, a.name as area_name, t.id, t.name, t.seats, t.status, t.current_order_id
      from areas a join dining_tables t on t.area_id = a.id and t.archived_at is null
      where a.outlet_id = ${s.outletId} and a.archived_at is null
      order by a.sort, a.name, length(t.name), t.name`),
  );
  const areas: PosArea[] = [];
  for (const r of rows) {
    let area = areas.find((a) => a.id === r.area_id);
    if (!area) {
      area = { id: r.area_id, name: r.area_name, tables: [] };
      areas.push(area);
    }
    area.tables.push({
      id: r.id,
      name: r.name,
      seats: r.seats,
      status: r.status,
      currentOrderId: r.current_order_id,
    });
  }
  return json({ areas });
});
