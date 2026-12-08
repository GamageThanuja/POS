import { describe, expect, it } from "vitest";
import { csrfToken, randomToken, sha256 } from "./tokens";

describe("tokens", () => {
  it("random tokens are 32 bytes of base64url and unique", () => {
    const a = randomToken();
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(randomToken()).not.toBe(a);
  });

  it("sha256 is deterministic", () => {
    expect(sha256("abc").toString("hex")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("CSRF tokens depend on the secret and the session", () => {
    const secret = "ab".repeat(32);
    const t = csrfToken(secret, "s1");
    expect(csrfToken(secret, "s1")).toBe(t);
    expect(csrfToken(secret, "s2")).not.toBe(t);
    expect(csrfToken("cd".repeat(32), "s1")).not.toBe(t);
    expect(csrfToken("not-hex-secret-value", "s1")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
