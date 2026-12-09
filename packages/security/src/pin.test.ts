import { describe, expect, it } from "vitest";
import { hashPin, isValidPin, pinLookupKey, safeEqual, verifyPin } from "./pin";

const pepper = "ab".repeat(32);
const outlet = "019af000-0000-7000-8000-000000000002";

describe("PINs", () => {
  it("accepts exactly 4 digits (owner 2026-12-10)", () => {
    for (const ok of ["1234", "0000", "9876"]) expect(isValidPin(ok)).toBe(true);
    for (const bad of ["123", "12345", "123456", "12a4", " 1234", ""])
      expect(isValidPin(bad)).toBe(false);
  });

  it("hashes with argon2id and verifies", async () => {
    const h = await hashPin("4821");
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(h).not.toContain("4821");
    expect(await verifyPin(h, "4821")).toBe(true);
    expect(await verifyPin(h, "4822")).toBe(false);
    expect(await verifyPin(h, "abc")).toBe(false);
    expect(await verifyPin("not-a-hash", "4821")).toBe(false);
    await expect(hashPin("12")).rejects.toThrow(/4 digits/);
  });

  it("derives a per-outlet lookup key", () => {
    const a = pinLookupKey(pepper, outlet, "4821");
    expect(a).toHaveLength(32);
    expect(safeEqual(a, pinLookupKey(pepper, outlet, "4821"))).toBe(true);
    expect(safeEqual(a, pinLookupKey(pepper, "other-outlet", "4821"))).toBe(false);
    expect(safeEqual(a, pinLookupKey(pepper, outlet, "4822"))).toBe(false);
    expect(safeEqual(a, Buffer.alloc(31))).toBe(false);
    expect(() => pinLookupKey("abcd", outlet, "4821")).toThrow(/PIN_PEPPER/);
    expect(() => pinLookupKey(pepper, outlet, "1")).toThrow(/4 digits/);
  });
});
