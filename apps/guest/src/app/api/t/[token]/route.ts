import { clientIp, json, rateLimit, route } from "@/lib/server/http";
import { loadGuestView } from "@/lib/server/guest";

export const dynamic = "force-dynamic";

/** The menu, the table's order and its QR requests (FR-QR-02, -05). */
export const GET = route("guest.view", async (req, ctx) => {
  rateLimit(`view:${clientIp(req)}`, 120, 60_000);
  const { token } = await ctx.params;
  return json(await loadGuestView(token ?? ""));
});
