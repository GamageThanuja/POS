import { EnvValidationError, dbToolEnvSchema, parseEnv, serverEnv } from "./env";
import { loadRootEnv } from "./load-env";

const files = loadRootEnv();
try {
  const env = serverEnv();
  parseEnv(dbToolEnvSchema, process.env);
  console.log(`Environment OK (${files.length ? files.join(", ") : "process env only"}).`);
  console.log(
    `  NODE_ENV=${env.NODE_ENV} APP_URL=${env.APP_URL} EMAIL_DRIVER=${env.EMAIL_DRIVER} SMS_DRIVER=${env.SMS_DRIVER}`,
  );
} catch (e) {
  if (e instanceof EnvValidationError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
