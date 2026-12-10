import { describe, expect, it } from "vitest";
import {
  EnvValidationError,
  dbToolEnvSchema,
  guestEnvSchema,
  parseEnv,
  realtimeEnvSchema,
  serverEnv,
  serverEnvSchema,
} from "./env";

const hex32 = "ab".repeat(32);
const valid = {
  DATABASE_URL: "postgresql://pos_app:p@localhost:5432/pos",
  APP_URL: "https://localhost",
  SESSION_SECRET: hex32,
  PIN_PEPPER: Buffer.alloc(32, 7).toString("base64"),
  APP_ENCRYPTION_KEY: hex32,
  QR_TOKEN_SECRET: hex32,
};

describe("server env", () => {
  it("parses a complete env and applies defaults", () => {
    const env = parseEnv(serverEnvSchema, valid);
    expect(env.DEFAULT_CURRENCY).toBe("LKR");
    expect(env.DEFAULT_TIMEZONE).toBe("Asia/Colombo");
    expect(env.UPLOADS_DIR).toBe("/data/uploads");
    expect(env.EMAIL_DRIVER).toBe("console");
    expect(env.SMTP_HOST).toBeUndefined();
  });

  it("treats blank optional strings as unset", () => {
    expect(parseEnv(serverEnvSchema, { ...valid, SMTP_HOST: "" }).SMTP_HOST).toBeUndefined();
  });

  it("fails fast listing bad keys without leaking values", () => {
    const { DATABASE_URL: _d, ...rest } = valid;
    try {
      parseEnv(serverEnvSchema, { ...rest, SESSION_SECRET: "short-secret-value" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvValidationError);
      const msg = (e as Error).message;
      expect(msg).toContain("DATABASE_URL");
      expect(msg).toContain("SESSION_SECRET");
      expect(msg).not.toContain("short-secret-value");
    }
  });

  it("rejects a non-postgres database URL", () => {
    expect(() => parseEnv(serverEnvSchema, { ...valid, DATABASE_URL: "mysql://x" })).toThrowError(
      /DATABASE_URL/,
    );
  });

  it("names the root when the source is not an object", () => {
    try {
      parseEnv(serverEnvSchema, undefined as unknown as Record<string, string>);
      expect.unreachable();
    } catch (e) {
      expect((e as EnvValidationError).issues[0]!.key).toBe("(root)");
    }
  });

  it("memoises serverEnv() from process.env", () => {
    const saved = { ...process.env };
    Object.assign(process.env, valid);
    try {
      expect(serverEnv()).toBe(serverEnv());
    } finally {
      process.env = saved;
    }
  });
});

describe("tool and service envs", () => {
  it("db tooling needs admin and migration URLs and role passwords", () => {
    expect(() => parseEnv(dbToolEnvSchema, {})).toThrowError(/ADMIN_DATABASE_URL/);
    const env = parseEnv(dbToolEnvSchema, {
      ADMIN_DATABASE_URL: "postgresql://postgres:x@db:5432/pos",
      MIGRATION_DATABASE_URL: "postgresql://pos_owner:x@db:5432/pos",
      DB_OWNER_PASSWORD: "x",
      DB_APP_PASSWORD: "y",
      DB_GUEST_PASSWORD: "z",
    });
    expect(env.NODE_ENV).toBe("development");
  });

  it("the guest app needs only its own role, the app URL and the QR secret (P2-QR)", () => {
    expect(() => parseEnv(guestEnvSchema, { DATABASE_URL: valid.DATABASE_URL })).toThrowError(
      /GUEST_DATABASE_URL/,
    );
    const env = parseEnv(guestEnvSchema, {
      GUEST_DATABASE_URL: "postgresql://pos_guest:x@db:5432/pos",
      APP_URL: valid.APP_URL,
      QR_TOKEN_SECRET: hex32,
    });
    expect(env.QR_TOKEN_SECRET).toBe(hex32);
  });

  it("GUEST_PUBLIC_URL is optional and must be a URL", () => {
    expect(parseEnv(serverEnvSchema, { ...valid, GUEST_PUBLIC_URL: "" }).GUEST_PUBLIC_URL).toBe(
      undefined,
    );
    expect(() => parseEnv(serverEnvSchema, { ...valid, GUEST_PUBLIC_URL: "nope" })).toThrowError(
      /GUEST_PUBLIC_URL/,
    );
  });

  it("realtime defaults its port", () => {
    const env = parseEnv(realtimeEnvSchema, {
      DATABASE_URL: valid.DATABASE_URL,
      APP_URL: valid.APP_URL,
    });
    expect(env.REALTIME_PORT).toBe(4000);
  });
});
