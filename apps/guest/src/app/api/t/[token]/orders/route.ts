import { guestOrderSchema } from "@pos/contracts/qr";
import { clientIp, json, rateLimit, readBody, route } from "@/lib/server/http";
import { placeGuestOrder } from "@/lib/server/guest";

export const dynamic = "force-dynamic";

/** A guest's order from the table (FR-QR-03, -04, -10). */
export const POST = route("guest.order", async (req, ctx) => {
  rateLimit(`order:${clientIp(req)}`, 10, 60_000);
  const { token = "" } = await ctx.params;
  rateLimit(`order-table:${token}`, 10, 60_000);
  const body = await readBody(req, guestOrderSchema);
  return json(await placeGuestOrder(token, body), 201);
});
