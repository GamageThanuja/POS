import { loadRootEnv } from "@pos/config/load-env";
import { defineConfig } from "drizzle-kit";

loadRootEnv();

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  // drizzle-kit introspects as the schema owner.
  dbCredentials: { url: process.env.MIGRATION_DATABASE_URL ?? "" },
  schemaFilter: ["public", "reporting"],
  casing: "snake_case",
  strict: true,
  verbose: true,
});
