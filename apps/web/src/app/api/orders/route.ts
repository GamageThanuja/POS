import { createOrderSchema } from "@pos/contracts/pos";
import { json, readJson, route } from "@/lib/server/http";
import { sessionFor } from "@/lib/server/pos/guard";
import { createOrder, listOpenOrders, loadOrder } from "@/lib/server/pos/orders";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** Running orders (any terminal can pick one up). */
export const GET = route("orders.list", async (req) => {
  const s = await sessionFor(req);
  return json({ orders: await inTenant(s.tenantId, (tx) => listOpenOrders(tx, s.outletId)) });
});

/** Opens an order and sends round 1 (FR-ORD-03). Idempotent on clientId (CLAUDE.md rule 8). */
export const POST = route("orders.create", async (req) => {
  const s = await sessionFor(req, "order.take");
  const body = await readJson(req, createOrderSchema);
  const order = await inTenant(s.tenantId, async (tx) => {
    const id = await createOrder(tx, s, body, req);
    return loadOrder(tx, s.outletId, id);
  });
  return json(order, { status: 201 });
});
