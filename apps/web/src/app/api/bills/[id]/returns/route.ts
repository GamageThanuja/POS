import { returnSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { createReturn, loadRefundSlip, loadReturnable } from "@/lib/server/pos/returns";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** A paid bill opened for a return: what is left and earlier returns (RET1; URS §11). */
export const GET = route("bills.returnable", async (req, ctx) => {
  const s = await sessionFor(req, "bill.refund");
  const id = await idParam(ctx, "Bill");
  return json(await inTenant(s.tenantId, (tx) => loadReturnable(tx, s.outletId, id)));
});

/**
 * Return all or some of a paid bill (URS §11; FR-VOID-02, -04; FR-USR-06):
 * always a manager PIN (owner decision 2026-12-09); idempotent on clientId.
 */
export const POST = route("bills.return", async (req, ctx) => {
  const s = await sessionFor(req, "bill.refund");
  const id = await idParam(ctx, "Bill");
  const body = await readJson(req, returnSchema);
  const slip = await inTenant(s.tenantId, async (tx) => {
    const refundId = await createReturn(tx, s, req, id, body);
    return loadRefundSlip(tx, s.outletId, refundId);
  });
  return json(slip, { status: 201 });
});
