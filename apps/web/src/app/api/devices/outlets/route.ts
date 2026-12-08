import { outletDirectorySchema } from "@pos/contracts/auth";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/server/db";
import { HttpError, json, route } from "@/lib/server/http";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

/** Pairing step 1 (docs/plans/M2.md): the outlets this server runs. Ids and names only. */
export const GET = route("devices.outlets", async (req) => {
  if (!rateLimit(`outlets:${clientIp(req)}`, 60, 60_000))
    throw new HttpError(429, "rate_limited", "Too many requests. Wait a minute.");
  const rows = await getDb().db.execute<{ outlet_id: string; code: string; name: string }>(
    sql`select outlet_id, code, name from auth_outlet_directory()`,
  );
  return json(
    outletDirectorySchema.parse({
      outlets: rows.map((r) => ({ id: r.outlet_id, code: r.code, name: r.name })),
    }),
  );
});
