#!/usr/bin/env node
// Creates or completes the root .env from .env.example.
// - Every `<generate>` value becomes 32 random bytes (hex).
// - `<NAME>` placeholders inside other values are replaced with that key's value.
// - An existing .env is never overwritten: only missing keys are added.
// Secrets are never printed.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const examplePath = join(root, ".env.example");
const envPath = join(root, ".env");

const KEY_LINE = /^([A-Z0-9_]+)=(.*)$/;

function parse(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = KEY_LINE.exec(line);
    if (m) values.set(m[1], m[2]);
  }
  return values;
}

const exampleText = readFileSync(examplePath, "utf8");
const existingText = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
const existing = parse(existingText);

// Resolve values: keep existing ones, generate secrets for the rest.
const resolved = new Map(existing);
for (const [key, value] of parse(exampleText)) {
  if (resolved.has(key)) continue;
  resolved.set(key, value === "<generate>" ? randomBytes(32).toString("hex") : value);
}
// Fill <KEY> references (only for keys newly taken from the example).
for (const [key, value] of resolved) {
  if (existing.has(key)) continue;
  resolved.set(
    key,
    value.replace(/<([A-Z0-9_]+)>/g, (whole, ref) => resolved.get(ref) ?? whole),
  );
}

let output;
const added = [];
if (!existingText) {
  // Fresh file: keep the example's comments and order.
  output = exampleText.replace(/^([A-Z0-9_]+)=.*$/gm, (_line, key) => {
    added.push(key);
    return `${key}=${resolved.get(key)}`;
  });
} else {
  const missing = [...resolved.keys()].filter((k) => !existing.has(k));
  added.push(...missing);
  output =
    existingText.replace(/\n*$/, "\n") +
    (missing.length
      ? `\n# Added by pnpm setup:env\n${missing.map((k) => `${k}=${resolved.get(k)}`).join("\n")}\n`
      : "");
}

const unresolved = [...resolved].filter(([, v]) => /<[A-Za-z0-9_]+>/.test(v)).map(([k]) => k);
if (unresolved.length) {
  console.error(`Unresolved placeholders in: ${unresolved.join(", ")}`);
  process.exit(1);
}

writeFileSync(envPath, output, { mode: 0o600 });
chmodSync(envPath, 0o600);
console.log(
  existingText
    ? `.env kept; ${added.length ? `added ${added.join(", ")}` : "nothing missing"}.`
    : `.env created with fresh secrets (${added.length} keys).`,
);
