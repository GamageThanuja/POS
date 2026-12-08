import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PORT ?? 3000);
/** Set E2E_BASE_URL=https://localhost to test the full Docker stack behind Caddy. */
const external = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // Locally the specs share one `pnpm dev` server (unoptimised builds, argon2 PIN
  // hashing per login): more than two browsers at once starve it and logins time out.
  ...(process.env.CI ? {} : { workers: 2 }),
  // `pnpm dev` compiles routes on first use and hashes PINs with argon2id; give it time.
  expect: { timeout: 10_000 },
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    // Caddy's local CA is not in Playwright's trust store.
    ignoreHTTPSErrors: !!external,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: external
    ? undefined
    : {
        command: process.env.CI ? `pnpm start --port ${PORT}` : `pnpm dev --port ${PORT}`,
        url: `http://localhost:${PORT}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
