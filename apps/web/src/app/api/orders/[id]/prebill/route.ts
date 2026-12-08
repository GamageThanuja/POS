import { prebillSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { printPreBill } from "@/lib/server/pos/bills";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadReceipt } from "@/lib/server/pos/pay";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** FR-BIL-01: the guest bill ("Not a receipt"); a reprint may need approval (W18). */
export const POST = route("orders.prebill", async (req, ctx) => {
  const s = await sessionFor(req, "bill.prebill");
  const id = await idParam(ctx);
  const body = await readJson(req, prebillSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      const billId = await printPreBill(tx, s, req, id, body.version);
      return loadReceipt(tx, s.outletId, billId);
    }),
    { status: 201 },
  );
});
