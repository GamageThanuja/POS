import { voidLineSchema } from "@pos/contracts/pos";
import { authorize } from "@/lib/server/auth/permissions";
import { json, readJson, route } from "@/lib/server/http";
import { idParam, sessionFor } from "@/lib/server/pos/guard";
import { loadOrder, voidLine } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/**
 * Void a sent line (FR-VOID-01, -02; FR-USR-06): by default a manager
 * approves it in W6; the token is bound to {line, reason, made}.
 */
export const POST = route("orders.void_line", async (req, ctx) => {
  const s = await sessionFor(req, "order.void_line");
  const id = await idParam(ctx);
  const body = await readJson(req, voidLineSchema);
  return json(
    await inTenant(s.tenantId, async (tx) => {
      const { approverId } = await authorize(tx, s, req, {
        permission: "order.void_line",
        subjectType: "order_line",
        subjectId: body.lineId,
        context: {},
        payload: { orderId: id, lineId: body.lineId, reason: body.reason, made: body.made },
      });
      await voidLine(tx, s, id, body, approverId);
      return loadOrder(tx, s.outletId, id);
    }),
  );
});
