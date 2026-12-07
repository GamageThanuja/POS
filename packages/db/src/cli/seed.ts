import { dbToolEnvSchema, parseEnv } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { createLogger } from "@pos/config/logger";
import { createDb } from "../client";
import { seeds } from "../seeds";

const log = createLogger({ name: "db:seed" });

loadRootEnv();
const env = parseEnv(dbToolEnvSchema, process.env);
const { db, close } = createDb(env.MIGRATION_DATABASE_URL, { max: 1 });
try {
  if (seeds.length === 0) {
    log.info("no seed modules registered yet (the seed arrives with M1)");
  }
  await db.transaction(async (tx) => {
    for (const seed of seeds) {
      log.info({ seed: seed.name }, "seeding");
      await seed.run(tx);
    }
  });
  log.info({ count: seeds.length }, "seed complete");
} finally {
  await close();
}
