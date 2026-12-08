import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * Device, session and approval tokens (NFR-06, docs/plans/M2.md). Tokens are
 * 32 random bytes in base64url; the database keeps only sha256(token), so a
 * database leak does not yield usable cookies.
 */

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string | Buffer): Buffer {
  return createHash("sha256").update(value).digest();
}

/** CSRF token bound to one session: HMAC(secret, "csrf:" ‖ session token). */
export function csrfToken(secret: string, sessionToken: string): string {
  const key = /^[0-9a-f]+$/i.test(secret) ? Buffer.from(secret, "hex") : Buffer.from(secret);
  return createHmac("sha256", key).update(`csrf:${sessionToken}`).digest("base64url");
}
