import postgres from "postgres";

export const OWNER_ROLE = "pos_owner";
export const APP_ROLE = "pos_app";

export interface BootstrapOptions {
  /** Superuser connection to the target database. */
  adminUrl: string;
  ownerPassword: string;
  appPassword: string;
  timezone?: string;
}

/**
 * Idempotently creates the database roles (CLAUDE.md: RLS as defence in depth):
 * - pos_owner owns the schema and runs migrations and seeds;
 * - pos_app is what web, realtime and worker connect as. It is not a superuser,
 *   cannot bypass RLS and owns nothing except the pg-boss schema.
 * Passwords are (re)applied on every run so rotating them in .env takes effect.
 * They are passed as bind parameters and quoted with format(%L), never concatenated.
 */
export async function bootstrapDatabase(opts: BootstrapOptions): Promise<void> {
  const sql = postgres(opts.adminUrl, { max: 1, onnotice: () => {} });
  /** Runs a query expected to return exactly one row. */
  const one = async <T>(rows: Promise<T[]>): Promise<T> => {
    const [row] = await rows;
    if (!row) throw new Error("bootstrap: expected one row");
    return row;
  };
  try {
    for (const [role, password] of [
      [OWNER_ROLE, opts.ownerPassword],
      [APP_ROLE, opts.appPassword],
    ] as const) {
      const { exists } = await one(
        sql<
          { exists: boolean }[]
        >`select exists(select 1 from pg_roles where rolname = ${role}) as exists`,
      );
      const verb = exists ? "alter" : "create";
      const { stmt } = await one(
        sql<{ stmt: string }[]>`select format(
          ${verb + " role %I with login nosuperuser nocreaterole nocreatedb nobypassrls password %L"},
          ${role}::text, ${password}::text) as stmt`,
      );
      await sql.unsafe(stmt);
    }

    const { db, tz } = await one(
      sql<{ db: string; tz: string }[]>`select format('%I', current_database()) as db,
        format('alter database %I set timezone = %L', current_database(), ${opts.timezone ?? "Asia/Colombo"}::text) as tz`,
    );
    await sql.unsafe(`
      alter database ${db} owner to ${OWNER_ROLE};
      alter schema public owner to ${OWNER_ROLE};
      revoke create on schema public from public;
      grant connect, temporary on database ${db} to ${APP_ROLE};
      grant usage on schema public to ${APP_ROLE};
      create schema if not exists pgboss authorization ${APP_ROLE};
    `);
    await sql.unsafe(tz);
  } finally {
    await sql.end({ timeout: 5 });
  }
}
