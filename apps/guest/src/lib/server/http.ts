import "server-only";
import { createLogger } from "@pos/config/logger";
import type { z } from "zod";
import { env } from "@/env.server";

/**
 * Public route plumbing for guests' phones (PROMPT_PHASE2 §QR: strict validation,
 * rate limits, 100 kB bodies). Guests have no session: the table's signed token
 * in the URL is the only credential, and every write is limited per address and
 * per table.
 */

const log = createLogger({ name: "guest" });
const MAX_BODY = 100 * 1024;

export class GuestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (m: string) => new GuestError(400, "bad_request", m);

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

const windows = new Map<string, { count: number; resetAt: number }>();

/** Fixed-window limiter (one guest process per installation). */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()) {
  if (windows.size > 10_000) for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
  const w = windows.get(key);
  if (!w || w.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  w.count += 1;
  if (w.count > limit)
    throw new GuestError(429, "rate_limited", "Too many requests. Wait a moment and try again.");
}

export function resetRateLimits() {
  windows.clear();
}

/** Behind Caddy the client address is the first X-Forwarded-For entry. */
export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/** Same origin, JSON, at most 100 kB, valid against `schema`. */
export async function readBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const origin = req.headers.get("origin");
  const ok = (() => {
    if (!origin) return false;
    try {
      const o = new URL(origin);
      if (o.origin === new URL(env().APP_URL).origin) return true;
      // `next dev` on its own port, or a LAN address while testing with a phone.
      return (
        env().NODE_ENV !== "production" &&
        o.host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))
      );
    } catch {
      return false;
    }
  })();
  if (!ok) throw new GuestError(403, "forbidden", "Cross-site request refused");
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    throw new GuestError(415, "bad_request", "Send JSON");
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY) throw new GuestError(413, "bad_request", "The order is too large");
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_BODY)
    throw new GuestError(413, "bad_request", "The order is too large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest("The request body is not valid JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badRequest(
      issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid input",
    );
  }
  return parsed.data;
}

type Handler = (
  req: Request,
  ctx: { params: Promise<Record<string, string>> },
) => Promise<Response>;

/** Error envelope like the POS API ({ error: { code, message } }). */
export function route(name: string, handler: Handler): Handler {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (e) {
      if (e instanceof GuestError) {
        log.info({ route: name, status: e.status, code: e.code }, "request refused");
        return json({ error: { code: e.code, message: e.message } }, e.status);
      }
      log.error({ route: name, err: e }, "unhandled error");
      return json(
        { error: { code: "internal", message: "Something went wrong. Please ask a waiter." } },
        500,
      );
    }
  };
}
