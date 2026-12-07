import { describe, expect, it } from "vitest";
import { runCheck, summarise } from "./health";

describe("runCheck", () => {
  it("reports success with latency", async () => {
    let t = 100;
    const r = await runCheck(
      async () => void (t += 5),
      1000,
      () => t,
    );
    expect(r).toEqual({ ok: true, ms: 5 });
  });

  it("hides the underlying error message", async () => {
    const r = await runCheck(async () => {
      throw new Error("password authentication failed for user pos_app");
    });
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ error: "unavailable" });
    expect(JSON.stringify(r)).not.toContain("pos_app");
  });

  it("times out a hanging probe", async () => {
    const r = await runCheck(() => new Promise(() => {}), 10);
    expect(r).toMatchObject({ ok: false, error: "timeout" });
  });
});

describe("summarise", () => {
  it("is ok only when every check is ok", () => {
    expect(summarise({ a: { ok: true, ms: 1 } }).status).toBe("ok");
    expect(
      summarise({ a: { ok: true, ms: 1 }, b: { ok: false, ms: 1, error: "timeout" } }).status,
    ).toBe("degraded");
  });
});
