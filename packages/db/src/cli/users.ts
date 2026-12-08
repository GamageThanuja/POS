import { randomInt } from "node:crypto";
import { hashPin, isValidPin, pinLookupKey } from "@pos/security/pin";
import { and, asc, eq } from "drizzle-orm";
import type { Transaction } from "../client";
import * as s from "../schema";
import { audit, CliError, inTenant, type Actor, type CliContext } from "./context";

/** Staff management without a back office (FR-USR-03, FR-ADM-10; prompt §5.6). PINs are never logged. */

const ROLES = ["owner", "manager", "cashier", "waiter", "kitchen"] as const;
type RoleCode = (typeof ROLES)[number];

/** True when another user already has this PIN at any of `outletIds`. */
async function pinTaken(
  tx: Transaction,
  ctx: CliContext,
  pin: string,
  exceptUser?: string,
  outletIds: readonly string[] = [ctx.outletId],
): Promise<boolean> {
  for (const outletId of outletIds) {
    const rows = await tx
      .select({ userId: s.userOutlets.userId })
      .from(s.userOutlets)
      .where(
        and(
          eq(s.userOutlets.outletId, outletId),
          eq(s.userOutlets.pinLookup, pinLookupKey(ctx.env.PIN_PEPPER, outletId, pin)),
        ),
      );
    if (rows.some((r) => r.userId !== exceptUser)) return true;
  }
  return false;
}

/** A random 4-digit PIN not used by anyone else at the outlet ("auto-generated", W18). */
async function choosePin(
  tx: Transaction,
  ctx: CliContext,
  requested: string | undefined,
  exceptUser?: string,
  outletIds: readonly string[] = [ctx.outletId],
): Promise<string> {
  if (requested !== undefined) {
    if (!isValidPin(requested)) throw new CliError("A PIN must be 4 to 6 digits");
    if (await pinTaken(tx, ctx, requested, exceptUser, outletIds))
      throw new CliError("That PIN is already used at this outlet");
    return requested;
  }
  for (let i = 0; i < 50; i++) {
    const pin = String(randomInt(0, 10_000)).padStart(4, "0");
    if (!(await pinTaken(tx, ctx, pin, exceptUser, outletIds))) return pin;
  }
  throw new CliError("Could not find a free 4-digit PIN; pass --pin with 5 or 6 digits");
}

/** Managers manage cashiers, waiters and kitchen staff; only the owner manages owners and managers. */
function assertCanManage(actor: Actor, targetRole: string): void {
  if (["owner", "manager"].includes(targetRole) && actor.role !== "owner") {
    throw new CliError(`Only the owner can manage ${targetRole} accounts`);
  }
}

async function findUser(tx: Transaction, ctx: CliContext, name: string) {
  const rows = await tx
    .select({ id: s.users.id, name: s.users.name, status: s.users.status, role: s.roles.code })
    .from(s.users)
    .innerJoin(s.roles, eq(s.roles.id, s.users.roleId))
    .where(and(eq(s.users.tenantId, ctx.tenantId), eq(s.users.name, name)));
  if (rows.length === 0) throw new CliError(`No user named "${name}"`);
  if (rows.length > 1) throw new CliError(`Several users are named "${name}"`);
  return rows[0]!;
}

export async function listUsers(ctx: CliContext) {
  return inTenant(ctx, (tx) =>
    tx
      .select({
        name: s.users.name,
        role: s.roles.code,
        status: s.users.status,
        mobile: s.users.mobile,
      })
      .from(s.users)
      .innerJoin(s.roles, eq(s.roles.id, s.users.roleId))
      .orderBy(asc(s.roles.code), asc(s.users.name)),
  );
}

export async function addUser(
  ctx: CliContext,
  actor: Actor,
  input: { name: string; role: string; mobile?: string; pin?: string },
): Promise<{ pin: string }> {
  if (!ROLES.includes(input.role as RoleCode))
    throw new CliError(`Role must be one of ${ROLES.join(", ")}`);
  assertCanManage(actor, input.role);
  if (!input.name.trim()) throw new CliError("Name is required");
  return inTenant(ctx, async (tx) => {
    const dup = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(and(eq(s.users.tenantId, ctx.tenantId), eq(s.users.name, input.name)));
    if (dup.length) throw new CliError(`A user named "${input.name}" already exists`);
    const [role] = await tx
      .select({ id: s.roles.id })
      .from(s.roles)
      .where(eq(s.roles.code, input.role));
    const pin = await choosePin(tx, ctx, input.pin);
    const [user] = await tx
      .insert(s.users)
      .values({
        tenantId: ctx.tenantId,
        name: input.name.trim(),
        mobile: input.mobile ?? "",
        roleId: role!.id,
        pinHash: await hashPin(pin),
        // FR-ADM-10: the staff member changes the PIN at first login.
        mustChangePin: true,
        createdBy: actor.id,
      })
      .returning({ id: s.users.id });
    await tx.insert(s.userOutlets).values({
      tenantId: ctx.tenantId,
      userId: user!.id,
      outletId: ctx.outletId,
      pinLookup: pinLookupKey(ctx.env.PIN_PEPPER, ctx.outletId, pin),
    });
    await audit(tx, ctx, actor, "user.create", { type: "user", id: user!.id }, null, {
      name: input.name,
      role: input.role,
      mobile: input.mobile ?? "",
    });
    return { pin };
  });
}

export async function resetPin(
  ctx: CliContext,
  actor: Actor,
  name: string,
  requested?: string,
): Promise<{ pin: string }> {
  return inTenant(ctx, async (tx) => {
    const user = await findUser(tx, ctx, name);
    assertCanManage(actor, user.role);
    // The PIN hash is per user, so the lookup key changes at every outlet they work at.
    const outlets = await tx
      .select({ outletId: s.userOutlets.outletId })
      .from(s.userOutlets)
      .where(eq(s.userOutlets.userId, user.id));
    const outletIds = outlets.map((o) => o.outletId);
    const pin = await choosePin(tx, ctx, requested, user.id, outletIds);
    await tx
      .update(s.users)
      .set({ pinHash: await hashPin(pin), mustChangePin: true, updatedBy: actor.id })
      .where(eq(s.users.id, user.id));
    for (const outletId of outletIds) {
      await tx
        .update(s.userOutlets)
        .set({ pinLookup: pinLookupKey(ctx.env.PIN_PEPPER, outletId, pin) })
        .where(and(eq(s.userOutlets.userId, user.id), eq(s.userOutlets.outletId, outletId)));
    }
    // Lock out any existing sessions of that user.
    await tx
      .update(s.sessions)
      .set({ revokedAt: new Date() })
      .where(eq(s.sessions.userId, user.id));
    await audit(tx, ctx, actor, "user.pin_reset", { type: "user", id: user.id }, null, {
      mustChangePin: true,
    });
    return { pin };
  });
}

/** Deactivate a leaver without deleting their history (FR-USR-03). */
export async function deactivateUser(ctx: CliContext, actor: Actor, name: string): Promise<void> {
  await inTenant(ctx, async (tx) => {
    const user = await findUser(tx, ctx, name);
    if (user.id === actor.id) throw new CliError("You cannot deactivate yourself");
    assertCanManage(actor, user.role);
    if (user.status === "inactive") throw new CliError(`${name} is already inactive`);
    await tx
      .update(s.users)
      .set({ status: "inactive", deactivatedAt: new Date(), updatedBy: actor.id })
      .where(eq(s.users.id, user.id));
    await tx
      .update(s.sessions)
      .set({ revokedAt: new Date() })
      .where(eq(s.sessions.userId, user.id));
    await audit(
      tx,
      ctx,
      actor,
      "user.deactivate",
      { type: "user", id: user.id },
      { status: "active" },
      { status: "inactive" },
    );
  });
}
