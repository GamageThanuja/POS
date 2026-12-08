import { describe, expect, it } from "vitest";
import { canonicalJson } from "./canonical";

describe("canonicalJson (approval payload binding, FR-USR-05)", () => {
  it("sorts object keys at every depth so equal payloads hash equally", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[2,{"y":2,"z":1}]},"b":1}',
    );
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it("writes bigints as strings and keeps scalars", () => {
    expect(canonicalJson({ amount: 190_000n })).toBe('{"amount":"190000"}');
    expect(canonicalJson(null)).toBe("null");
    expect(canonicalJson("Rs.")).toBe('"Rs."');
    expect(canonicalJson(true)).toBe("true");
    expect(canonicalJson([])).toBe("[]");
  });

  it("drops undefined properties like JSON does, and treats undefined as null", () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson(undefined)).toBe("null");
    expect(canonicalJson([undefined])).toBe("[null]");
  });

  it("refuses values JSON cannot represent exactly", () => {
    expect(() => canonicalJson(Number.NaN)).toThrow(TypeError);
    expect(() => canonicalJson({ f: () => 1 })).toThrow(TypeError);
    expect(() => canonicalJson(new Date(0))).toThrow(TypeError);
    expect(() => canonicalJson(Symbol("x"))).toThrow(TypeError);
  });
});
