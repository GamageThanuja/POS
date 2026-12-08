import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "./db-errors";

describe("isUniqueViolation", () => {
  it("finds 23505 directly or in a wrapped cause, with an optional constraint", () => {
    const pg = Object.assign(new Error("dup"), {
      code: "23505",
      constraint_name: "user_outlets_pin_uq",
    });
    expect(isUniqueViolation(pg)).toBe(true);
    expect(isUniqueViolation(new Error("wrapped", { cause: pg }), "user_outlets_pin_uq")).toBe(
      true,
    );
    expect(isUniqueViolation(pg, "other_uq")).toBe(false);
    expect(isUniqueViolation(Object.assign(new Error("fk"), { code: "23503" }))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});
