import { guestCallSchema } from "@pos/contracts/qr";
import { clientIp, json, rateLimit, readBody, route } from "@/lib/server/http";
import { callStaff } from "@/lib/server/guest";

export const dynamic = "force-dynamic";

/** Call waiter / Ask for the bill (FR-QR-07). */
export const POST = route("guest.call", async (req, ctx) => {
  rateLimit(`call:${clientIp(req)}`, 20, 60_000);
  const { token = "" } = await ctx.params;
  const { kind } = await readBody(req, guestCallSchema);
  await callStaff(token, kind);
  return json({ ok: true });
});
