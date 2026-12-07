// Runtime entry for apps (web, realtime, worker). Migration tooling lives in
// "@pos/db/migrate" so app bundles never include the migrator or role bootstrap.
export * from "./client";
export * as schema from "./schema";
