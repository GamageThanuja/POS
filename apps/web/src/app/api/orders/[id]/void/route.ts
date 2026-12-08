import { voidOrderSchema } from "@pos/contracts/pos";
import { authorize } from "@/lib/server/auth/permissions";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { voidOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** W5b "Void order" (FR-USR-06): every line voided, the table freed; manager approval by default. */
export const POST = route("orders.void", async (req, ctx) => {
  const s = await sessionFor(req, "order.void_order");
  const id = await idParam(ctx);
  const body = await readJson(req, voidOrderSchema);
  await inTenant(s.tenantId, async (tx) => {
    const { approverId } = await authorize(tx, s, req, {
      permission: "order.void_order",
      subjectType: "order",
      subjectId: id,
      context: {},
      payload: { orderId: id, reason: body.reason, made: body.made },
    });
    await voidOrder(tx, s, id, body, approverId);
  });
  return json({ status: "voided" });
});
