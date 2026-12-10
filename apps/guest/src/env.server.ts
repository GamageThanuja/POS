import "server-only";
import { guestEnvSchema, parseEnv, type GuestEnv } from "@pos/config/env";

let cached: GuestEnv | undefined;

/** Validated env of the guest app (fails fast on first use). */
export function env(): GuestEnv {
  cached ??= parseEnv(guestEnvSchema, process.env);
  return cached;
}
