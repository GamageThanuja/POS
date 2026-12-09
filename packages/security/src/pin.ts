import { createHmac, timingSafeEqual } from "node:crypto";
import { hash, verify, type Algorithm } from "@node-rs/argon2";

/**
 * Staff PINs (FR-USR-01, NFR-06, prompt §5.2): exactly 4 digits (owner 2026-12-10), stored as an
 * argon2id hash plus a lookup key HMAC-SHA256(pepper, outlet_id ‖ pin) that is
 * unique per outlet, so a PIN identifies one user at the outlet without
 * scanning hashes. PINs are never logged or stored in clear.
 */

export const PIN_PATTERN = /^\d{4}$/;

export function isValidPin(pin: string): boolean {
  return PIN_PATTERN.test(pin);
}

/** argon2id, OWASP 2024 minimum (19 MiB, 2 iterations). */
/** Algorithm.Argon2id (an ambient const enum, so not importable as a value). */
const ARGON2ID = 2 as Algorithm;
const OPTIONS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export async function hashPin(pin: string): Promise<string> {
  if (!isValidPin(pin)) throw new RangeError("A PIN must be 4 digits");
  return hash(pin, OPTIONS);
}

export async function verifyPin(pinHash: string, pin: string): Promise<boolean> {
  if (!isValidPin(pin)) return false;
  try {
    return await verify(pinHash, pin);
  } catch {
    return false;
  }
}

/** HMAC lookup key; the pepper (PIN_PEPPER) is a server secret of ≥ 32 bytes (hex). */
export function pinLookupKey(pepperHex: string, outletId: string, pin: string): Buffer {
  if (!isValidPin(pin)) throw new RangeError("A PIN must be 4 digits");
  const pepper = Buffer.from(pepperHex, "hex");
  if (pepper.length < 32) throw new RangeError("PIN_PEPPER must be at least 32 bytes of hex");
  return createHmac("sha256", pepper).update(`${outletId}\u0000${pin}`).digest();
}

/** Constant-time comparison of two lookup keys or token hashes. */
export function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
