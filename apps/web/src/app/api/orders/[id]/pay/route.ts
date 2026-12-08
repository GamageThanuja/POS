import { paySchema } from "@pos/contracts/pos";
import { authorize } from "@/lib/server/auth/permissions";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadReceipt, payOrder } from "@/lib/server/pos/pay";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/**
 * W11 payment (FR-BIL-05..-08, -13): settles the order and issues the final
 * bill. Idempotent on clientId: a retry returns the same bill (rule 8).
 */
export const POST = route("orders.pay", async (req, ctx) => {
  const s = await sessionFor(req, "payment.take");
  const id = await idParam(ctx);
  const body = await readJson(req, paySchema);
  const receipt = await inTenant(s.tenantId, async (tx) => {
    await authorize(tx, s, req, {
      permission: "payment.take",
      subjectType: "order",
      subjectId: id,
      context: {},
      payload: null,
    });
    const billId = await payOrder(tx, s, id, body);
    return loadReceipt(tx, s.outletId, billId);
  });
  return json(receipt, { status: 201 });
});
