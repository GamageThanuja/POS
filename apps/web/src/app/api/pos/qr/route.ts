import { json, route } from "@/lib/server/http";
import { sessionFor } from "@/lib/server/pos/guard";
import { listQr } from "@/lib/server/pos/qr";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/**
 * QR orders waiting for a waiter and open table calls (P2-QR, FR-QR-04, -07).
 * Loading the list also sends queued QR rounds to the kitchen.
 */
export const GET = route("pos.qr", async (req) => {
  const s = await sessionFor(req);
  return json(await inTenant(s.tenantId, (tx) => listQr(tx, s)));
});
