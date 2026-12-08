import type { Transaction } from "../client";
import { seedPhase1, type SeedOptions, type SeedSummary } from "./phase1";

export interface SeedModule {
  name: string;
  run: (tx: Transaction, opts: SeedOptions) => Promise<SeedSummary>;
}

/** Ordered seed modules, all run in one transaction by `pnpm db:seed`. */
export const seeds: SeedModule[] = [{ name: "phase1", run: seedPhase1 }];

export type { SeedOptions, SeedSummary };
