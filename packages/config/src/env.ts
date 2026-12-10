import { z } from "zod";

/**
 * Environment contract. Secrets come from the git-ignored root `.env`
 * (created by `pnpm setup:env`) or from the container environment.
 * There are no public (`NEXT_PUBLIC_*`) secrets: the browser only talks to
 * the same origin, so nothing secret is ever inlined into the client bundle.
 */

const nonEmpty = z.string().trim().min(1);
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === "" ? undefined : v));

const postgresUrl = z
  .string()
  .trim()
  .regex(/^postgres(ql)?:\/\//, "must be a postgres:// or postgresql:// URL");

/** A random secret of at least 32 bytes, base64 or hex encoded. */
const secret32 = nonEmpty.refine(
  (v) => {
    const bytes = /^[0-9a-f]+$/i.test(v) ? v.length / 2 : Buffer.from(v, "base64").length;
    return bytes >= 32;
  },
  { message: "must be at least 32 random bytes (run pnpm setup:env)" },
);

const nodeEnv = z.enum(["development", "test", "production"]).default("development");
const logLevel = z
  .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
  .default("info");

export const serverEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  LOG_LEVEL: logLevel,

  /** Application role (pos_app): row level security applies to it. */
  DATABASE_URL: postgresUrl,

  APP_URL: z.url(),
  /** Signs session and CSRF tokens. */
  SESSION_SECRET: secret32,
  /** HMAC pepper for the PIN lookup key HMAC(pepper, outlet_id‖pin). */
  PIN_PEPPER: secret32,
  /** AES-256-GCM key for provider credentials stored in settings. */
  APP_ENCRYPTION_KEY: secret32,
  /** Signs the table QR tokens (P2-QR); apps/guest verifies them with the same key. */
  QR_TOKEN_SECRET: secret32,
  /**
   * Where guests' phones open the QR menu, printed on the table cards. Defaults to
   * APP_URL + "/g" (Caddy routes /g to apps/guest); set it to a LAN address for testing.
   */
  GUEST_PUBLIC_URL: optionalString.pipe(z.url().optional()),

  DEFAULT_TIMEZONE: nonEmpty.default("Asia/Colombo"),
  DEFAULT_CURRENCY: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default("LKR"),

  UPLOADS_DIR: nonEmpty.default("/data/uploads"),
  /** Internal URL the web app uses to reach apps/realtime health. */
  REALTIME_INTERNAL_URL: z.url().default("http://localhost:4000"),
  /**
   * Where browsers reach apps/realtime (FR-TBL-05): "same-origin" behind Caddy,
   * a URL such as http://localhost:4000 under `pnpm dev`, or unset when there is
   * no realtime service (screens then fall back to polling).
   */
  REALTIME_PUBLIC_URL: z
    .union([z.literal("same-origin"), z.url()])
    .optional()
    .or(z.literal("").transform(() => undefined)),

  EMAIL_DRIVER: z.enum(["console", "smtp"]).default("console"),
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: optionalString,
  SMTP_PASSWORD: optionalString,
  EMAIL_FROM: nonEmpty.default("POS <no-reply@example.com>"),

  SMS_DRIVER: z.enum(["console", "http"]).default("console"),
  SMS_HTTP_URL: optionalString,
  SMS_HTTP_API_KEY: optionalString,
  SMS_SENDER_ID: optionalString,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: { key: string; message: string }[]) {
    super(
      "Invalid or missing environment variables:\n" +
        issues.map((i) => `  - ${i.key}: ${i.message}`).join("\n") +
        "\nRun `pnpm setup:env` to create .env at the repo root.",
    );
    this.name = "EnvValidationError";
  }
}

/** Parses `source` against `schema`. Error messages name keys only, never values. */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined>,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((i) => ({
        key: i.path.join(".") || "(root)",
        message: i.message,
      })),
    );
  }
  return result.data;
}

let cachedServerEnv: ServerEnv | undefined;

/** Validated server environment (memoised). Fails fast on first call if invalid. */
export function serverEnv(): ServerEnv {
  cachedServerEnv ??= parseEnv(serverEnvSchema, process.env);
  return cachedServerEnv;
}

/** Database tooling: bootstrap (superuser), migrations (owner) and seeding. */
export const dbToolEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  LOG_LEVEL: logLevel,
  /** Superuser URL, used only to create/update the pos_owner and pos_app roles. */
  ADMIN_DATABASE_URL: postgresUrl,
  /** Schema owner (pos_owner): runs migrations and seeds. */
  MIGRATION_DATABASE_URL: postgresUrl,
  DB_OWNER_PASSWORD: nonEmpty,
  DB_APP_PASSWORD: nonEmpty,
  DB_GUEST_PASSWORD: nonEmpty,
});
export type DbToolEnv = z.infer<typeof dbToolEnvSchema>;

/** Worker and realtime services: app role plus logging. */
export const serviceEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  LOG_LEVEL: logLevel,
  DATABASE_URL: postgresUrl,
});
export type ServiceEnv = z.infer<typeof serviceEnvSchema>;

export const realtimeEnvSchema = serviceEnvSchema.extend({
  REALTIME_PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.url(),
});
export type RealtimeEnv = z.infer<typeof realtimeEnvSchema>;

/** The QR ordering app (apps/guest, decision D1): its own locked-down database role. */
export const guestEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  LOG_LEVEL: logLevel,
  /** pos_guest: reads the menu and one table's order, adds QR orders and calls. */
  GUEST_DATABASE_URL: postgresUrl,
  APP_URL: z.url(),
  QR_TOKEN_SECRET: secret32,
});
export type GuestEnv = z.infer<typeof guestEnvSchema>;
