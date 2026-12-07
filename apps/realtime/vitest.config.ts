import { loadRootEnv } from "@pos/config/load-env";
import { defineConfig } from "vitest/config";

// Integration tests read TEST_DATABASE_URL from the root .env (CI sets it directly).
loadRootEnv();

export default defineConfig({
  test: { include: ["src/**/*.test.ts"], fileParallelism: false, testTimeout: 30_000 },
});
