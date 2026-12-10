import type { TestProject } from "vitest/node";
import { resetTestDatabase, siblingDatabase } from "@pos/db/testing";

declare module "vitest" {
  export interface ProvidedContext {
    guestTestEnv: Record<string, string> | null;
  }
}

/** Guest-app integration tests get their own database (`<TEST_DATABASE_URL>_guest`). */
export default async function setup(project: TestProject) {
  const adminBase = process.env.TEST_DATABASE_URL;
  if (!adminBase) {
    project.provide("guestTestEnv", null);
    return;
  }
  const adminUrl = await siblingDatabase(adminBase, "guest");
  const { guestUrl, ownerUrl } = await resetTestDatabase(adminUrl);
  project.provide("guestTestEnv", {
    GUEST_DATABASE_URL: guestUrl,
    TEST_OWNER_URL: ownerUrl,
    QR_TOKEN_SECRET: "ab".repeat(32),
    APP_URL: "http://guest.test",
    LOG_LEVEL: "silent",
    NODE_ENV: "test",
  });
}
