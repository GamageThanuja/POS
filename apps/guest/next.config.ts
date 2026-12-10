import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

// One .env at the monorepo root, like apps/web.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
loadEnvConfig(root, process.env.NODE_ENV !== "production", undefined, true);

/**
 * The QR ordering app (decision D1): guests' phones, served by Caddy under /g.
 * It has no staff screens, no cookies and its own database role.
 */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  basePath: "/g",
  reactStrictMode: true,
  poweredByHeader: false,
  output: "standalone",
  devIndicators: false,
  outputFileTracingRoot: root,
  transpilePackages: ["@pos/core", "@pos/config", "@pos/db", "@pos/contracts", "@pos/security"],
  serverExternalPackages: ["pino", "postgres", "@node-rs/argon2"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
