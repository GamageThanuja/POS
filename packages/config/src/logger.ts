import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";

/** Keys whose values are always replaced with "[REDACTED]" at any of the listed depths. */
export const SECRET_KEYS = [
  "password",
  "pin",
  "pinHash",
  "secret",
  "token",
  "accessToken",
  "refreshToken",
  "apiKey",
  "api_key",
  "authorization",
  "cookie",
  "set-cookie",
  "authToken",
  "privateKey",
  "credentials",
  "csrfToken",
  "approvalToken",
  "deviceToken",
  "cardNumber",
  "cvv",
  "SESSION_SECRET",
  "PIN_PEPPER",
  "APP_ENCRYPTION_KEY",
  "DATABASE_URL",
  "ADMIN_DATABASE_URL",
  "MIGRATION_DATABASE_URL",
  "POSTGRES_PASSWORD",
  "DB_OWNER_PASSWORD",
  "DB_APP_PASSWORD",
  "SMTP_PASSWORD",
  "SMS_HTTP_API_KEY",
] as const;

function redactPaths(): string[] {
  const paths: string[] = [];
  for (const key of SECRET_KEYS) {
    const k = /^[A-Za-z_$][\w$]*$/.test(key) ? key : `["${key}"]`;
    const sep = k.startsWith("[") ? "" : ".";
    paths.push(k, `*${sep}${k}`, `*.*${sep}${k}`);
  }
  return paths;
}

/** Structured JSON logger. Secret-looking keys are always redacted (options cannot disable it). */
export function createLogger(options: LoggerOptions = {}, destination?: DestinationStream): Logger {
  const opts: LoggerOptions = {
    level: process.env.LOG_LEVEL ?? "info",
    base: { service: options.name ?? "pos" },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...options,
    redact: { paths: redactPaths(), censor: "[REDACTED]" },
  };
  return destination ? pino(opts, destination) : pino(opts);
}

export type { Logger };
