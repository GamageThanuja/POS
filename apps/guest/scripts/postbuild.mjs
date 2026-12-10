// Next's standalone output omits static assets; copy them next to server.js
// so `pnpm start` and the Docker image serve the same files.
import { cpSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(app, ".next/standalone/apps/guest");
if (!existsSync(target)) throw new Error("standalone output missing; is output: 'standalone' set?");
cpSync(join(app, ".next/static"), join(target, ".next/static"), { recursive: true });
if (existsSync(join(app, "public")))
  cpSync(join(app, "public"), join(target, "public"), { recursive: true });
console.log("postbuild: static assets copied into standalone output");
