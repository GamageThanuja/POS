import type { Transaction } from "../client";

export interface SeedModule {
  name: string;
  run: (tx: Transaction) => Promise<void>;
}

/**
 * Ordered seed modules, all run in one transaction by `pnpm db:seed`.
 * Empty in M0: the seed (outlet, floor plan, menu, users) arrives with the
 * M1 schema (docs/PROMPT_PHASE1.md §5.6).
 */
export const seeds: SeedModule[] = [];
