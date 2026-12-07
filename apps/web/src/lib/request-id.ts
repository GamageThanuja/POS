/** Header carrying the per-request correlation id (set by middleware, echoed to clients). */
export const REQUEST_ID_HEADER = "x-request-id";

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Keeps an incoming request id only if it is a short, log-safe token
 * (e.g. one Caddy or a client set); otherwise mints a new UUID.
 */
export function resolveRequestId(incoming: string | null | undefined): string {
  return incoming && SAFE_ID.test(incoming) ? incoming : crypto.randomUUID();
}
