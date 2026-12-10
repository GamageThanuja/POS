import { DEFAULT_MATRIX, type Rule } from "@pos/core/auth";
import { hashPassword } from "@pos/security/password";
import { hashPin, pinLookupKey } from "@pos/security/pin";
import { and, eq, sql } from "drizzle-orm";
import type { Transaction } from "../client";
import * as s from "../schema";
import * as d from "./data";

/**
 * Idempotent Phase 1 seed (docs/plans/M1.md §4). Upserts by natural keys so
 * a second run changes nothing; PINs are only hashed for users that don't
 * exist yet. Runs as pos_owner with app.tenant_id set (RLS is forced).
 */

/** Whole rupees → minor units, without floats (seed prices are whole rupees). */
const rs = (n: number) => {
  if (!Number.isSafeInteger(n)) throw new RangeError(`Seed price ${n} must be whole rupees`);
  return BigInt(n) * 100n;
};

export interface SeedOptions {
  /** PIN_PEPPER (hex), for the per-outlet PIN lookup key. */
  pinPepper: string;
}

export interface SeedSummary {
  tenantId: string;
  outletId: string;
  counts: Record<string, number>;
}

async function one<T>(rows: Promise<T[]>): Promise<T> {
  const [row] = await rows;
  if (!row) throw new Error("seed: expected a row");
  return row;
}

export async function seedPhase1(tx: Transaction, opts: SeedOptions): Promise<SeedSummary> {
  const tenantId = d.SEED_TENANT_ID;
  const outletId = d.SEED_OUTLET_ID;
  await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);

  await tx
    .insert(s.tenants)
    .values({ id: tenantId, name: d.outlet.name })
    .onConflictDoUpdate({ target: s.tenants.id, set: { name: d.outlet.name } });
  await tx
    .insert(s.outlets)
    .values({ id: outletId, tenantId, ...d.outlet })
    .onConflictDoUpdate({ target: s.outlets.id, set: { ...d.outlet } });
  const base = { tenantId, outletId };

  // Registers and stations.
  const registerIds = new Map<string, string>();
  for (const r of d.registers) {
    const row = await one(
      tx
        .insert(s.registers)
        .values({ ...base, ...r })
        .onConflictDoUpdate({
          target: [s.registers.outletId, s.registers.code],
          set: { name: r.name, billPrefix: r.billPrefix },
        })
        .returning({ id: s.registers.id }),
    );
    registerIds.set(r.code, row.id);
  }
  const stationIds = new Map<string, string>();
  for (const st of d.stations) {
    const row = await one(
      tx
        .insert(s.stations)
        .values({ ...base, ...st })
        .onConflictDoUpdate({
          target: [s.stations.outletId, s.stations.code],
          set: {
            name: st.name,
            ticketLabel: st.ticketLabel,
            archivedAt: null,
            autoAccept: st.autoAccept,
            sort: st.sort,
          },
        })
        .returning({ id: s.stations.id }),
    );
    stationIds.set(st.code, row.id);
  }

  // Roles and the W18 permission matrix.
  const roleIds = new Map<string, string>();
  for (const r of d.roles) {
    const row = await one(
      tx
        .insert(s.roles)
        .values({ tenantId, ...r })
        .onConflictDoUpdate({ target: [s.roles.tenantId, s.roles.code], set: { name: r.name } })
        .returning({ id: s.roles.id }),
    );
    roleIds.set(r.code, row.id);
  }
  let permissionRows = 0;
  for (const [role, rules] of Object.entries(DEFAULT_MATRIX)) {
    for (const [permission, rule] of Object.entries(rules) as [string, Rule][]) {
      const values = {
        mode: rule.mode,
        limitPercent: rule.limitPercent ?? null,
        limitMinor: rule.limitMinor ?? null,
      };
      await tx
        .insert(s.rolePermissions)
        .values({ tenantId, roleId: roleIds.get(role)!, permission, ...values })
        .onConflictDoUpdate({
          target: [s.rolePermissions.roleId, s.rolePermissions.permission],
          set: values,
        });
      permissionRows++;
    }
  }

  // Users (dev PINs) and their PIN lookup keys.
  for (const u of d.users) {
    const existing = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(and(eq(s.users.tenantId, tenantId), eq(s.users.name, u.name)));
    let userId = existing[0]?.id;
    if (!userId) {
      const row = await one(
        tx
          .insert(s.users)
          .values({
            tenantId,
            name: u.name,
            mobile: u.mobile,
            roleId: roleIds.get(u.role)!,
            pinHash: await hashPin(u.pin),
            mustChangePin: false,
            status: u.status,
            deactivatedAt: u.status === "inactive" ? new Date("2026-10-31T18:00:00+05:30") : null,
          })
          .returning({ id: s.users.id }),
      );
      userId = row.id;
    }
    // Back-office login, set once (a changed password is never overwritten).
    if ("backOffice" in u)
      await tx
        .update(s.users)
        .set({
          email: u.backOffice.email,
          passwordHash: await hashPassword(u.backOffice.password),
        })
        .where(and(eq(s.users.id, userId), sql`${s.users.passwordHash} is null`));
    await tx
      .insert(s.userOutlets)
      .values({
        tenantId,
        userId,
        outletId,
        pinLookup: pinLookupKey(opts.pinPepper, outletId, u.pin),
      })
      .onConflictDoNothing({ target: [s.userOutlets.userId, s.userOutlets.outletId] });
  }

  // Floor plan.
  let tableCount = 0;
  for (const a of d.areas) {
    const area = await one(
      tx
        .insert(s.areas)
        .values({ ...base, name: a.name, sort: a.sort })
        .onConflictDoUpdate({ target: [s.areas.outletId, s.areas.name], set: { sort: a.sort } })
        .returning({ id: s.areas.id }),
    );
    for (const t of a.tables) {
      const geometry = {
        shape: t.shape,
        seats: t.seats,
        x: t.x,
        y: t.y,
        w: t.w,
        h: t.h,
        areaId: area.id,
      };
      await tx
        .insert(s.diningTables)
        // Every table is QR-ready; the outlet switch (features.qrOrdering) starts off.
        .values({ ...base, name: t.name, qrEnabled: true, ...geometry })
        .onConflictDoUpdate({
          target: [s.diningTables.outletId, s.diningTables.name],
          set: geometry,
        });
      tableCount++;
    }
  }

  // Courses, taxes, tax groups.
  const courseIds = new Map<string, string>();
  for (const c of d.courses) {
    const row = await one(
      tx
        .insert(s.courses)
        .values({ tenantId, ...c })
        .onConflictDoUpdate({
          target: [s.courses.tenantId, s.courses.code],
          set: { name: c.name, sort: c.sort, fireImmediately: c.fireImmediately },
        })
        .returning({ id: s.courses.id }),
    );
    courseIds.set(c.code, row.id);
  }
  const taxIds = new Map<string, string>();
  for (const t of d.taxes) {
    const row = await one(
      tx
        .insert(s.taxes)
        .values({ tenantId, ...t })
        .onConflictDoUpdate({
          target: [s.taxes.tenantId, s.taxes.code, s.taxes.effectiveFrom],
          set: { name: t.name, ratePercent: t.ratePercent, inclusive: t.inclusive },
        })
        .returning({ id: s.taxes.id }),
    );
    taxIds.set(t.code, row.id);
  }
  const taxGroupIds = new Map<string, string>();
  for (const g of d.taxGroups) {
    const row = await one(
      tx
        .insert(s.taxGroups)
        .values({ tenantId, code: g.code, name: g.name })
        .onConflictDoUpdate({
          target: [s.taxGroups.tenantId, s.taxGroups.code],
          set: { name: g.name },
        })
        .returning({ id: s.taxGroups.id }),
    );
    taxGroupIds.set(g.code, row.id);
    for (const code of g.taxCodes) {
      await tx
        .insert(s.taxGroupTaxes)
        .values({ tenantId, taxGroupId: row.id, taxId: taxIds.get(code)! })
        .onConflictDoNothing();
    }
  }

  // Menu.
  const categoryIds = new Map<string, string>();
  for (const c of d.categories) {
    const values = {
      sort: c.sort,
      colour: c.colour,
      defaultStationId: stationIds.get(c.station)!,
      defaultCourseId: courseIds.get(c.course)!,
      reportGroup: c.reportGroup,
    };
    const row = await one(
      tx
        .insert(s.menuCategories)
        .values({ ...base, name: c.name, ...values })
        .onConflictDoUpdate({
          target: [s.menuCategories.outletId, s.menuCategories.name],
          set: values,
        })
        .returning({ id: s.menuCategories.id }),
    );
    categoryIds.set(c.name, row.id);
  }
  const addonGroupIds = new Map<string, string>();
  for (const g of d.addonGroups) {
    const values = { name: g.name, required: g.required, minChoices: g.min, maxChoices: g.max };
    const row = await one(
      tx
        .insert(s.addonGroups)
        .values({ ...base, code: g.code, ...values })
        .onConflictDoUpdate({ target: [s.addonGroups.outletId, s.addonGroups.code], set: values })
        .returning({ id: s.addonGroups.id }),
    );
    addonGroupIds.set(g.code, row.id);
    for (const [i, o] of g.options.entries()) {
      await tx
        .insert(s.addonOptions)
        .values({ tenantId, groupId: row.id, name: o.name, priceMinor: rs(o.priceRs), sort: i })
        .onConflictDoUpdate({
          target: [s.addonOptions.groupId, s.addonOptions.name],
          set: { priceMinor: rs(o.priceRs), sort: i },
        });
    }
  }
  const categoryOf = new Map<string, (typeof d.categories)[number]>(
    d.categories.map((c) => [c.name, c]),
  );
  const itemIds = new Map<string, string>();
  for (const it of d.items) {
    const values = {
      categoryId: categoryIds.get(it.category)!,
      name: it.name,
      ticketName: it.ticketName ?? null,
      description: it.description ?? null,
      priceMinor: rs(it.priceRs),
      courseId: courseIds.get(categoryOf.get(it.category)!.course)!,
      taxGroupId: taxGroupIds.get(it.taxGroup ?? "STD")!,
      isCombo: it.combo ?? false,
      isFavourite: it.favourite !== undefined,
      favouriteSort: it.favourite ?? null,
      active: true,
    };
    const row = await one(
      tx
        .insert(s.menuItems)
        .values({ ...base, code: it.code, ...values })
        .onConflictDoUpdate({ target: [s.menuItems.outletId, s.menuItems.code], set: values })
        .returning({ id: s.menuItems.id }),
    );
    itemIds.set(it.code, row.id);
    const soldOut = it.soldOut ?? false;
    await tx
      .insert(s.itemAvailability)
      .values({ ...base, itemId: row.id, soldOut, soldOutAt: soldOut ? new Date() : null })
      .onConflictDoNothing();
    for (const [i, code] of (it.addons ?? []).entries()) {
      await tx
        .insert(s.menuItemAddonGroups)
        .values({ tenantId, itemId: row.id, groupId: addonGroupIds.get(code)!, sort: i })
        .onConflictDoUpdate({
          target: [s.menuItemAddonGroups.itemId, s.menuItemAddonGroups.groupId],
          set: { sort: i },
        });
    }
  }
  for (const c of d.combos) {
    for (const [gi, g] of c.groups.entries()) {
      const group = await one(
        tx
          .insert(s.comboGroups)
          .values({ tenantId, comboItemId: itemIds.get(c.combo)!, name: g.name, sort: gi })
          .onConflictDoUpdate({
            target: [s.comboGroups.comboItemId, s.comboGroups.name],
            set: { sort: gi },
          })
          .returning({ id: s.comboGroups.id }),
      );
      for (const [ci, ch] of g.choices.entries()) {
        await tx
          .insert(s.comboChoices)
          .values({
            tenantId,
            comboGroupId: group.id,
            itemId: itemIds.get(ch.item)!,
            extraPriceMinor: rs(ch.extraRs),
            sort: ci,
          })
          .onConflictDoUpdate({
            target: [s.comboChoices.comboGroupId, s.comboChoices.itemId],
            set: { extraPriceMinor: rs(ch.extraRs), sort: ci },
          });
      }
    }
  }
  let priceListItemCount = 0;
  for (const pl of d.priceLists) {
    const values = { name: pl.name, orderTypes: [...pl.orderTypes], isDefault: pl.isDefault };
    const row = await one(
      tx
        .insert(s.priceLists)
        .values({ ...base, code: pl.code, ...values })
        .onConflictDoUpdate({ target: [s.priceLists.outletId, s.priceLists.code], set: values })
        .returning({ id: s.priceLists.id }),
    );
    if (pl.markupPercent === 0) continue;
    for (const it of d.items) {
      // +markup, rounded up to Rs. 10 (integer maths: ceil(p × (100 + m) / 1000) × 10).
      const markedUp = BigInt(it.priceRs) * BigInt(100 + pl.markupPercent);
      const price = Number(((markedUp + 999n) / 1000n) * 10n);
      await tx
        .insert(s.priceListItems)
        .values({
          tenantId,
          priceListId: row.id,
          itemId: itemIds.get(it.code)!,
          priceMinor: rs(price),
        })
        .onConflictDoUpdate({
          target: [s.priceListItems.priceListId, s.priceListItems.itemId],
          set: { priceMinor: rs(price) },
        });
      priceListItemCount++;
    }
  }

  // Payments, payouts, printers.
  for (const pm of d.paymentMethods) {
    const featureFlag = "featureFlag" in pm ? pm.featureFlag : null;
    const values = {
      name: pm.name,
      kind: pm.kind,
      referenceMode: pm.referenceMode,
      sort: pm.sort,
      featureFlag,
      active: featureFlag === null,
    };
    await tx
      .insert(s.paymentMethods)
      .values({ ...base, code: pm.code, ...values })
      .onConflictDoUpdate({
        target: [s.paymentMethods.outletId, s.paymentMethods.code],
        set: values,
      });
  }
  for (const name of d.payoutCategories) {
    await tx
      .insert(s.payoutCategories)
      .values({ ...base, name })
      .onConflictDoNothing();
  }
  for (const p of d.printers) {
    const values = {
      agentPrinterName: p.agentPrinterName,
      connection: p.connection,
      address: p.address,
      registerId: "register" in p ? registerIds.get(p.register)! : null,
      printsReports: [...p.reports],
    };
    const row = await one(
      tx
        .insert(s.printers)
        .values({ ...base, name: p.name, ...values })
        .onConflictDoUpdate({ target: [s.printers.outletId, s.printers.name], set: values })
        .returning({ id: s.printers.id }),
    );
    if ("station" in p) {
      await tx
        .insert(s.stationPrinters)
        .values({ tenantId, stationId: stationIds.get(p.station)!, printerId: row.id })
        .onConflictDoNothing();
    }
  }

  // Settings (fixed effective date so a re-run updates the same rows).
  const effectiveFrom = new Date(d.SETTINGS_EFFECTIVE_FROM);
  for (const [key, value] of Object.entries(d.settings)) {
    await tx
      .insert(s.settings)
      .values({ ...base, key, value, effectiveFrom })
      .onConflictDoUpdate({
        target: [s.settings.outletId, s.settings.key, s.settings.effectiveFrom],
        set: { value },
      });
  }

  // Placeholder chart of accounts and mappings (URS §17).
  for (const a of d.accounts) {
    const row = await one(
      tx
        .insert(s.chartOfAccounts)
        .values({ tenantId, code: a.code, name: a.name, type: a.type })
        .onConflictDoUpdate({
          target: [s.chartOfAccounts.tenantId, s.chartOfAccounts.code],
          set: { name: a.name, type: a.type },
        })
        .returning({ id: s.chartOfAccounts.id }),
    );
    for (const purpose of a.purposes) {
      await tx
        .insert(s.accountMappings)
        .values({ tenantId, purpose, accountId: row.id })
        .onConflictDoUpdate({
          target: [s.accountMappings.tenantId, s.accountMappings.purpose],
          set: { accountId: row.id },
        });
    }
  }

  for (const c of d.customers) {
    const values = {
      name: c.name,
      email: c.email,
      address: c.address,
      taxNumber: c.taxNumber,
      creditAllowed: c.creditAllowed,
      creditLimitMinor: rs(c.creditLimitRs),
    };
    await tx
      .insert(s.customers)
      .values({ tenantId, phone: c.phone, ...values })
      .onConflictDoUpdate({
        target: [s.customers.tenantId, s.customers.phone],
        targetWhere: sql`phone is not null`,
        set: values,
      });
  }

  return {
    tenantId,
    outletId,
    counts: {
      registers: d.registers.length,
      stations: d.stations.length,
      users: d.users.length,
      rolePermissions: permissionRows,
      tables: tableCount,
      items: d.items.length,
      priceListItems: priceListItemCount,
      printers: d.printers.length,
      settings: Object.keys(d.settings).length,
      accounts: d.accounts.length,
    },
  };
}
