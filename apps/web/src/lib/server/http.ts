import "server-only";
import type { ApiError, ApiErrorCode } from "@pos/contracts/auth";
import { type z } from "zod";
import { env } from "@/env.server";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { requestLog } from "./log";

/**
 * Route handler plumbing (docs/plans/M2.md §1): one error envelope, Zod input
 * validation, and the cross-site guards every mutation must pass (JSON body,
 * same-origin Origin header). Session and CSRF checks live in auth/session.ts.
 */

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly extra: Omit<ApiError, "code" | "message"> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, "bad_request", message);
export const forbidden = (message = "You are not allowed to do this") =>
  new HttpError(403, "forbidden", message);
export const conflict = (message: string) => new HttpError(409, "conflict", message);

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  headers.set("cache-control", "no-store");
  return new Response(
    JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    {
      ...init,
      headers,
    },
  );
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Mutations must come from the POS's own origin (APP_URL). Comparing with the
 * request's Host alone would let a DNS-rebinding page pass (review fix 8).
 * `next dev` on another port may also use its own host.
 */
export function assertSameOrigin(req: Request): void {
  const { APP_URL, NODE_ENV } = env();
  const origin = req.headers.get("origin");
  let allowed = false;
  try {
    if (origin) {
      const o = new URL(origin);
      allowed = o.origin === new URL(APP_URL).origin;
      if (!allowed && NODE_ENV === "development") {
        const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
        allowed = o.host === host;
      }
    }
  } catch {
    allowed = false;
  }
  if (!allowed) throw new HttpError(403, "forbidden", "Cross-site request refused");
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415 as number, "bad_request", "Send JSON");
  }
}

export async function readJson<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await req.json();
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

export type RouteContext = { params: Promise<Record<string, string>> };
type Handler = (req: Request, ctx: RouteContext) => Promise<Response>;

/** Wraps a route handler: guards, error envelope, structured log with the request id. */
export function route(name: string, handler: Handler): Handler {
  return async (req, ctx) => {
    const log = requestLog(req, name);
    const requestId = req.headers.get(REQUEST_ID_HEADER) ?? undefined;
    try {
      if (MUTATING.has(req.method)) assertSameOrigin(req);
      return await handler(req, ctx);
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status >= 500) log.error({ err: e }, "request failed");
        else log.info({ status: e.status, code: e.code }, "request refused");
        return json(
          { error: { code: e.code, message: e.message, requestId, ...e.extra } },
          { status: e.status, headers: e.headers },
        );
      }
      log.error({ err: e }, "unhandled error");
      return json(
        {
          error: {
            code: "internal",
            message: "Something went wrong. Quote this id if it keeps happening.",
            requestId,
          },
        },
        { status: 500 },
      );
    }
  };
}
