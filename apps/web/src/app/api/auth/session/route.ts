import { requireSession } from "@/lib/server/auth/session";
import { toSessionInfo } from "@/lib/server/auth/session-info";
import { json, route } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** The signed-in user on this device, the CSRF token for mutations and the idle lock (FR-USR-02). */
export const GET = route("auth.session", async (req) =>
  json(await toSessionInfo(await requireSession(req))),
);
