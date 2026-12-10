import { describe, expect, it } from "vitest";
import { signTableToken, verifyTableToken } from "./qr";

const SECRET = "ab".repeat(32);
const OTHER = "cd".repeat(32);
const TABLE = "01930000-0000-7000-8000-000000000001";

describe("table QR tokens (P2-QR)", () => {
  it("round-trips the table id and version", () => {
    const token = signTableToken(SECRET, TABLE, 3);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(verifyTableToken(SECRET, token)).toEqual({ tableId: TABLE, version: 3 });
  });

  it("is short enough for a small QR code", () => {
    expect(signTableToken(SECRET, TABLE, 1).length).toBeLessThanOrEqual(48);
  });

  it("refuses another key, a tampered token and junk", () => {
    const token = signTableToken(SECRET, TABLE, 1);
    expect(verifyTableToken(OTHER, token)).toBeNull();
    const bytes = Buffer.from(token, "base64url");
    bytes[0] = bytes[0]! ^ 1;
    expect(verifyTableToken(SECRET, bytes.toString("base64url"))).toBeNull();
    const bumped = Buffer.from(token, "base64url");
    bumped[17] = bumped[17]! + 1;
    expect(verifyTableToken(SECRET, bumped.toString("base64url"))).toBeNull();
    expect(verifyTableToken(SECRET, "")).toBeNull();
    expect(verifyTableToken(SECRET, "not a token!")).toBeNull();
    expect(verifyTableToken(SECRET, token.slice(0, -2))).toBeNull();
  });

  it("changes when the version is bumped (rotating a card)", () => {
    expect(signTableToken(SECRET, TABLE, 1)).not.toBe(signTableToken(SECRET, TABLE, 2));
  });

  it("rejects bad input when signing", () => {
    expect(() => signTableToken(SECRET, "nope", 1)).toThrow(RangeError);
    expect(() => signTableToken(SECRET, TABLE, 0)).toThrow(RangeError);
    expect(() => signTableToken("short", TABLE, 1)).toThrow(RangeError);
  });
});
