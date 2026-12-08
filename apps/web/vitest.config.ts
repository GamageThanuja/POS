import path from "node:path";
import { loadRootEnv } from "@pos/config/load-env";
import { defineConfig } from "vitest/config";

// Integration tests read TEST_DATABASE_URL from the root .env (CI sets it directly).
loadRootEnv();

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // "server-only" throws outside the React server bundle; route handlers are plain functions here.
      "server-only": path.resolve(__dirname, "test/server-only.ts"),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    setupFiles: ["test/setup.ts"],
    // Integration tests share one database; run files serially.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
