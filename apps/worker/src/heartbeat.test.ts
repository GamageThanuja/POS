import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { heartbeatAge, startHeartbeat } from "./heartbeat";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("heartbeat", () => {
  it("writes immediately when healthy", () => {
    const dir = mkdtempSync(join(tmpdir(), "hb-"));
    dirs.push(dir);
    const file = join(dir, "beat");
    const stop = startHeartbeat(file, () => true);
    stop();
    expect(heartbeatAge(readFileSync(file, "utf8"))).toBeLessThan(1000);
  });

  it("does not write when unhealthy", () => {
    const dir = mkdtempSync(join(tmpdir(), "hb-"));
    dirs.push(dir);
    const file = join(dir, "beat");
    startHeartbeat(file, () => false)();
    expect(() => readFileSync(file)).toThrow();
  });

  it("treats missing or garbage content as infinitely old", () => {
    expect(heartbeatAge(undefined)).toBe(Number.POSITIVE_INFINITY);
    expect(heartbeatAge("abc")).toBe(Number.POSITIVE_INFINITY);
    expect(heartbeatAge("1000", 4000)).toBe(3000);
  });
});
