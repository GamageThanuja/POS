import { inject } from "vitest";

const env = inject("guestTestEnv");
if (env) Object.assign(process.env, env);
