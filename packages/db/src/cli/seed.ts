import { dbToolEnvSchema, parseEnv } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { createLogger } from "@pos/config/logger";
import { z } from "zod";
import { createDb } from "../client";
import { seeds } from "../seeds";

const log = createLogger({ name: "db:seed" });

loadRootEnv();
const env = parseEnv(
  dbToolEnvSchema.extend({
    PIN_PEPPER: z.string().regex(/^[0-9a-f]{64,}$/i, "hex, at least 32 bytes"),
  }),
  process.env,
);
const { db, close } = createDb(env.MIGRATION_DATABASE_URL, { max: 1 });
try {
  await db.transaction(async (tx) => {
    for (const seed of seeds) {
      const summary = await seed.run(tx, { pinPepper: env.PIN_PEPPER });
      log.info({ seed: seed.name, ...summary.counts }, "seeded");
    }
  });
  log.info({ count: seeds.length }, "seed complete");
} finally {
  await close();
}
