// Runtime entry for apps (web, realtime, worker). Migrations, seed and the CLI
// run from src/cli, so app bundles never include the migrator or role bootstrap.
export * from "./client";
export * as schema from "./schema";
