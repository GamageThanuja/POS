import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Walks up from `start` to the directory holding `pnpm-workspace.yaml`. */
export function findWorkspaceRoot(start: string = process.cwd()): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`pnpm-workspace.yaml not found above ${start}`);
    dir = parent;
  }
}

/**
 * Loads `.env` files from the repo root (`.env.local` then `.env`).
 * Variables already present in `process.env` win, so CI/container values override files.
 * Outside a workspace (deployed Docker images) there is nothing to load: the
 * container environment is the only source.
 */
export function loadRootEnv(start?: string): string[] {
  let root: string;
  try {
    root = findWorkspaceRoot(start);
  } catch {
    return [];
  }
  const loaded: string[] = [];
  for (const name of [".env.local", ".env"]) {
    const file = join(root, name);
    if (existsSync(file)) {
      process.loadEnvFile(file);
      loaded.push(file);
    }
  }
  return loaded;
}
