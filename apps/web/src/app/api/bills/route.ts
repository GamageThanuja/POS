import { orderTypes, type OrderType } from "@pos/contracts/pos";
import { json, route } from "@/lib/server/http";
import { sessionFor } from "@/lib/server/pos/guard";
import { listPaidBills } from "@/lib/server/pos/returns";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/**
 * Paid bills for Returns (RET1): the latest, or those matching ?q= (bill,
 * order, name, table); ?type=dine_in|takeaway|delivery keeps one order type.
 */
export const GET = route("bills.list", async (req) => {
  const s = await sessionFor(req, "bill.refund");
  const params = new URL(req.url).searchParams;
  const q = (params.get("q") ?? "").slice(0, 40);
  const t = params.get("type");
  const type = (orderTypes as readonly string[]).includes(t ?? "") ? (t as OrderType) : null;
  return json({
    bills: await inTenant(s.tenantId, (tx) => listPaidBills(tx, s.outletId, q, type)),
  });
});
