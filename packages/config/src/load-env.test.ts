import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findWorkspaceRoot, loadRootEnv } from "./load-env";

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
  delete process.env.POS_TEST_ONLY_A;
  delete process.env.POS_TEST_ONLY_B;
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), "ws-"));
  dirs.push(root);
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []\n");
  mkdirSync(join(root, "apps/x"), { recursive: true });
  return root;
}

describe("loadRootEnv", () => {
  it("finds the workspace root from a nested directory", () => {
    const root = workspace();
    expect(findWorkspaceRoot(join(root, "apps/x"))).toBe(root);
  });

  it("loads .env from the root without overriding existing variables", () => {
    const root = workspace();
    writeFileSync(join(root, ".env"), "POS_TEST_ONLY_A=file\nPOS_TEST_ONLY_B=file\n");
    process.env.POS_TEST_ONLY_A = "process";
    expect(loadRootEnv(join(root, "apps/x"))).toEqual([join(root, ".env")]);
    expect(process.env.POS_TEST_ONLY_A).toBe("process");
    expect(process.env.POS_TEST_ONLY_B).toBe("file");
  });

  it("loads nothing outside a workspace (deployed containers)", () => {
    const dir = mkdtempSync(join(tmpdir(), "nows-"));
    dirs.push(dir);
    expect(() => findWorkspaceRoot(dir)).toThrow(/pnpm-workspace.yaml/);
    expect(loadRootEnv(dir)).toEqual([]);
  });
});
