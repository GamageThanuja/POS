import "server-only";

/** Reads one cookie from the request (route handlers don't use next/headers, so they stay testable). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      const value = part.slice(i + 1).trim();
      return /^[A-Za-z0-9_-]{16,128}$/.test(value) ? value : undefined;
    }
  }
  return undefined;
}

/**
 * httpOnly + Secure + SameSite=Strict (CLAUDE.md auth rules). Browsers accept
 * Secure cookies on http://localhost, so development uses the same flags.
 */
export function setCookie(res: Response, name: string, value: string, maxAgeSeconds?: number) {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", "Secure", "SameSite=Strict"];
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  res.headers.append("set-cookie", parts.join("; "));
}

export function clearCookie(res: Response, name: string) {
  res.headers.append(
    "set-cookie",
    `${name}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
  );
}

/** Chrome caps cookie lifetime at 400 days. */
export const DEVICE_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
