import { describe, expect, it } from "vitest";
import { resolveRequestId } from "./request-id";

describe("resolveRequestId", () => {
  it("keeps a safe incoming id", () => {
    expect(resolveRequestId("abc-12345678")).toBe("abc-12345678");
  });

  it.each([null, undefined, "", "short", "has spaces in it", "x".repeat(65), "inj\nected-line"])(
    "replaces an unsafe or missing id (%j)",
    (bad) => {
      const id = resolveRequestId(bad);
      expect(id).not.toBe(bad);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    },
  );
});
