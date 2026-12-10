import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Table QR tokens (P2-QR, PHASE2_DECISIONS D1). A fixed token per table, printed
 * on its card: base64url(table id (16 bytes) ‖ version (4 bytes) ‖ MAC (16 bytes)),
 * MAC = HMAC-SHA256(QR_TOKEN_SECRET, "qr-table:" ‖ id ‖ version), truncated.
 * Rotating the QR bumps the version stored on the table, so old cards stop working.
 * The token carries no tenant or price: the guest app resolves everything server-side.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAC_BYTES = 16;
const TOKEN_BYTES = 16 + 4 + MAC_BYTES;

function key(secret: string): Buffer {
  const k = /^[0-9a-f]+$/i.test(secret) ? Buffer.from(secret, "hex") : Buffer.from(secret);
  if (k.length < 32) throw new RangeError("QR_TOKEN_SECRET must be at least 32 bytes");
  return k;
}

function mac(secret: string, body: Buffer): Buffer {
  return createHmac("sha256", key(secret))
    .update("qr-table:")
    .update(body)
    .digest()
    .subarray(0, MAC_BYTES);
}

export function signTableToken(secret: string, tableId: string, version: number): string {
  if (!UUID.test(tableId)) throw new RangeError("tableId must be a UUID");
  if (!Number.isInteger(version) || version < 1 || version > 0xffffffff)
    throw new RangeError("version must be a positive integer");
  const body = Buffer.alloc(20);
  Buffer.from(tableId.replaceAll("-", ""), "hex").copy(body, 0);
  body.writeUInt32BE(version, 16);
  return Buffer.concat([body, mac(secret, body)]).toString("base64url");
}

/** The table and version inside a genuine token, or null. Constant-time MAC check. */
export function verifyTableToken(
  secret: string,
  token: string,
): { tableId: string; version: number } | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(token)) return null;
  const raw = Buffer.from(token, "base64url");
  if (raw.length !== TOKEN_BYTES) return null;
  const body = raw.subarray(0, 20);
  if (!timingSafeEqual(mac(secret, body), raw.subarray(20))) return null;
  const hex = body.subarray(0, 16).toString("hex");
  return {
    tableId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    version: body.readUInt32BE(16),
  };
}
