import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";
import base from "@pos/config/eslint";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  // Next first, so the shared typescript-eslint parser below takes precedence.
  ...compat.extends("next/core-web-vitals"),
  ...base,
  {
    rules: {
      // Server-only modules (DB, secrets) must never reach client components.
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
    files: [
      "src/app/**/route.ts",
      "src/app/**/page.tsx",
      "src/app/**/layout.tsx",
      "src/app/**/actions.ts",
      "src/lib/server/**/*.ts",
      "test/**/*.ts",
    ],
    rules: { "no-restricted-imports": "off" },
  },
];

export default config;
