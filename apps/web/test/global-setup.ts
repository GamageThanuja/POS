import type { TestProject } from "vitest/node";
import { TEST_PEPPER, resetTestDatabase, siblingDatabase } from "@pos/db/testing";

declare module "vitest" {
  export interface ProvidedContext {
    webTestEnv: Record<string, string> | null;
  }
}

/**
 * Web integration tests get their own database (`<TEST_DATABASE_URL>_web`),
 * reset, migrated and seeded once per run, so they can run beside the db
 * package's suite, which resets TEST_DATABASE_URL itself.
 */
export default async function setup(project: TestProject) {
  const adminBase = process.env.TEST_DATABASE_URL;
  if (!adminBase) {
    project.provide("webTestEnv", null);
    return;
  }
  const adminUrl = await siblingDatabase(adminBase, "web");
  const { appUrl, guestUrl } = await resetTestDatabase(adminUrl);
  project.provide("webTestEnv", {
    DATABASE_URL: appUrl,
    PIN_PEPPER: TEST_PEPPER,
    SESSION_SECRET: "ef".repeat(32),
    APP_ENCRYPTION_KEY: "12".repeat(32),
    QR_TOKEN_SECRET: "ab".repeat(32),
    GUEST_DATABASE_URL: guestUrl,
    APP_URL: "http://pos.test",
    // The developer's .env may point the cards at a LAN address; tests use APP_URL + /g.
    GUEST_PUBLIC_URL: "",
    LOG_LEVEL: "silent",
    NODE_ENV: "test",
  });
}
