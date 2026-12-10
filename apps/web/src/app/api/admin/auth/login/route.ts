import { BO_SESSION_COOKIE } from "@pos/contracts/auth";
import { adminLoginSchema } from "@pos/contracts/qr";
import { adminLogin } from "@/lib/server/admin/session";
import { setCookie } from "@/lib/server/cookies";
import { HttpError, json, readJson, route } from "@/lib/server/http";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { REQUEST_ID_HEADER } from "@/lib/request-id";

export const dynamic = "force-dynamic";

/** Back-office login by email and password (decision B1). */
export const POST = route("admin.login", async (req) => {
  if (!rateLimit(`bo-login:${clientIp(req)}`, 20, 60_000))
    throw new HttpError(429, "rate_limited", "Too many attempts. Wait a minute.");
  const body = await readJson(req, adminLoginSchema);
  const r = await adminLogin(body.email, body.password, req.headers.get(REQUEST_ID_HEADER));
  const res = json({ user: r.user, csrfToken: r.csrf });
  setCookie(res, BO_SESSION_COOKIE, r.token);
  return res;
});
