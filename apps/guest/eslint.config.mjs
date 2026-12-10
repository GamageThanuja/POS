import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";
import base from "@pos/config/eslint";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  ...compat.extends("next/core-web-vitals"),
  ...base,
  {
    rules: {
      // The database and secrets stay on the server.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/server/*", "@/env.server", "@pos/db", "@pos/db/*"],
              message: "Server-only module. Import it only from server code.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/app/**/route.ts", "src/app/**/page.tsx", "src/lib/server/**/*.ts", "test/**/*.ts"],
    rules: { "no-restricted-imports": "off" },
  },
];

export default config;
