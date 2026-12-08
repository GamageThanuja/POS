import "server-only";

/**
 * Fixed-window limiter for unauthenticated endpoints (pairing, PIN entry), an
 * extra layer on top of the per-device lockout (NFR-06). One web process per
 * installation, so memory is the right store.
 */
const windows = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (windows.size > 10_000) {
    for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
  }
  const w = windows.get(key);
  if (!w || w.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  w.count += 1;
  return w.count <= limit;
}

/** Behind Caddy the client address is the first X-Forwarded-For entry (Caddy replaces untrusted values). */
export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export function resetRateLimits() {
  windows.clear();
}
