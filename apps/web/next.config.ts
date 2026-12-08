import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

// One .env at the monorepo root serves web, realtime, worker and db tooling.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// forceReload: Next has already loaded (and cached) apps/web, which has no .env of its own.
loadEnvConfig(root, process.env.NODE_ENV !== "production", undefined, true);

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: "standalone",
  // The dev badge sits over the cart's bottom-left button (Dine-in).
  devIndicators: false,
  outputFileTracingRoot: root,
  transpilePackages: ["@pos/core", "@pos/ui", "@pos/config", "@pos/db", "@pos/contracts"],
  serverExternalPackages: ["pino", "postgres", "@node-rs/argon2"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
