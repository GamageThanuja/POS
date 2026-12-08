import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { dbToolEnvSchema, parseEnv } from "@pos/config/env";
import { loadRootEnv } from "@pos/config/load-env";
import { verifyPin } from "@pos/security/pin";
import { and, eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { z } from "zod";
import { createDb, type Database, type Transaction } from "../client";
import * as s from "../schema";

/**
 * Shared CLI plumbing (prompt §5.6): resolves the outlet, authenticates the
 * owner or manager running the command, and runs each change in one
 * transaction with the tenant set (RLS is forced) and an audit row.
 */

export const cliEnvSchema = dbToolEnvSchema.extend({
  PIN_PEPPER: z.string().regex(/^[0-9a-f]{64,}$/i, "hex, at least 32 bytes"),
  /** Non-interactive runs (CI, scripts) may pass the approving PIN here. */
  POS_CLI_PIN: z.string().optional(),
});
export type CliEnv = z.infer<typeof cliEnvSchema>;

export interface CliContext {
  env: CliEnv;
  db: Database;
  tenantId: string;
  outletId: string;
  outletName: string;
  close: () => Promise<void>;
}

export class CliError extends Error {}

export async function openContext(outletCode: string): Promise<CliContext> {
  loadRootEnv();
  const env = parseEnv(cliEnvSchema, process.env);
  // Outlet discovery happens before the tenant is known, so it reads as the
  // superuser (read-only). All changes run as pos_owner with the tenant set.
  const admin = postgres(env.ADMIN_DATABASE_URL, { max: 1, onnotice: () => {} });
  let outlet: { id: string; tenant_id: string; name: string } | undefined;
  try {
    const rows = await admin<{ id: string; tenant_id: string; name: string }[]>`
      select id, tenant_id, name from outlets where code = ${outletCode} and archived_at is null`;
    if (rows.length > 1) throw new CliError(`Outlet code ${outletCode} exists in several tenants`);
    outlet = rows[0];
  } finally {
    await admin.end();
  }
  if (!outlet)
    throw new CliError(`No outlet with code ${outletCode}. Has the seed run (pnpm db:seed)?`);
  const handle = createDb(env.MIGRATION_DATABASE_URL, { max: 1 });
  return {
    env,
    db: handle.db,
    tenantId: outlet.tenant_id,
    outletId: outlet.id,
    outletName: outlet.name,
    close: handle.close,
  };
}

export async function inTenant<T>(
  ctx: CliContext,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true)`);
    return fn(tx);
  });
}

async function askHidden(question: string): Promise<string> {
  if (!stdin.isTTY) throw new CliError("No terminal to ask for a PIN; set POS_CLI_PIN");
  const rl = createInterface({ input: stdin, output: stdout, terminal: true });
  // Mute echo while the PIN is typed.
  const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput;
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (s.startsWith(question)) write.call(rl, s);
  };
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
    stdout.write("\n");
  }
}

export interface Actor {
  id: string;
  name: string;
  role: string;
}

/** The owner or manager running the command proves who they are with their PIN. */
export async function authenticate(ctx: CliContext, name: string | undefined): Promise<Actor> {
  if (!name) throw new CliError('Pass --by "<owner or manager name>"');
  const rows = await inTenant(ctx, (tx) =>
    tx
      .select({
        id: s.users.id,
        name: s.users.name,
        pinHash: s.users.pinHash,
        role: s.roles.code,
        status: s.users.status,
        atOutlet: s.userOutlets.outletId,
      })
      .from(s.users)
      .innerJoin(s.roles, eq(s.roles.id, s.users.roleId))
      .leftJoin(
        s.userOutlets,
        and(eq(s.userOutlets.userId, s.users.id), eq(s.userOutlets.outletId, ctx.outletId)),
      )
      .where(and(eq(s.users.tenantId, ctx.tenantId), eq(s.users.name, name))),
  );
  const user = rows[0];
  const pin = ctx.env.POS_CLI_PIN ?? (await askHidden(`PIN for ${name}: `));
  // Same message for every failure, so names can't be probed. The approver must work at this outlet.
  const ok =
    user !== undefined &&
    user.status === "active" &&
    ["owner", "manager"].includes(user.role) &&
    user.atOutlet !== null &&
    (await verifyPin(user.pinHash, pin));
  if (!ok) {
    await inTenant(ctx, (tx) =>
      tx.insert(s.auditLog).values({
        tenantId: ctx.tenantId,
        outletId: ctx.outletId,
        userId: user?.id ?? null,
        action: "cli.auth_failed",
        entityType: "cli",
        after: { name },
        requestId: "cli",
      }),
    );
    throw new CliError("Not authorised: an active owner or manager name and PIN are required");
  }
  return { id: user.id, name: user.name, role: user.role };
}

export async function audit(
  tx: Transaction,
  ctx: CliContext,
  actor: Actor,
  action: string,
  entity: { type: string; id?: string | null },
  before: unknown,
  after: unknown,
): Promise<void> {
  await tx.insert(s.auditLog).values({
    tenantId: ctx.tenantId,
    outletId: ctx.outletId,
    userId: actor.id,
    action,
    entityType: entity.type,
    entityId: entity.id ?? null,
    before: before === null ? null : JSON.parse(JSON.stringify(before, bigintReplacer)),
    after: after === null ? null : JSON.parse(JSON.stringify(after, bigintReplacer)),
    requestId: "cli",
  });
}

export const bigintReplacer = (_k: string, v: unknown) =>
  typeof v === "bigint" ? v.toString() : v;
