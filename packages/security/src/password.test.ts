import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "./password";

describe("back-office passwords (decision B1)", () => {
  it("hashes with argon2id and verifies", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(h, "correct horse battery")).toBe(true);
    expect(await verifyPassword(h, "correct horse batterY")).toBe(false);
    expect(await verifyPassword("not a hash", "x")).toBe(false);
  });

  it("asks for at least 10 characters and at most 128", async () => {
    expect(passwordProblem("short")).toMatch(/10/);
    expect(passwordProblem("x".repeat(129))).toMatch(/128/);
    expect(passwordProblem("long enough pass")).toBeNull();
    await expect(hashPassword("short")).rejects.toThrow(RangeError);
    expect(await verifyPassword(await hashPassword("long enough pass"), "x".repeat(200))).toBe(
      false,
    );
  });
});
