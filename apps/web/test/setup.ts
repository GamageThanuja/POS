import { inject } from "vitest";

const env = inject("webTestEnv");
if (env) Object.assign(process.env, env);
