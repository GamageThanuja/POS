import "server-only";
import type { AdminQrPage } from "@pos/contracts/qr";
import type { Settings } from "@pos/contracts/settings";
import type { Transaction } from "@pos/db";
import { signTableToken } from "@pos/security/qr";
import QRCode from "qrcode";
import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { writeAudit } from "../audit";
import { HttpError } from "../http";
import { getSetting } from "../settings";
import { adminActor, type AdminCtx } from "./session";

/**
 * Back office "Floor plan & QR" (docs/plans/P2-QR.md §4; P2-3 QR cards, FR-QR-01):
 * one fixed signed QR per table, rotatable; the outlet switch for QR ordering.
 */

export function guestBaseUrl(): string {
  const e = env();
  return (e.GUEST_PUBLIC_URL ?? `${new URL(e.APP_URL).origin}/g`).replace(/\/+$/, "");
}

export function tableUrl(tableId: string, version: number): string {
  return `${guestBaseUrl()}/t/${signTableToken(env().QR_TOKEN_SECRET, tableId, version)}`;
}

const DEFAULT_FEATURES: Settings["features"] = {
  coupons: false,
  giftCards: false,
  loyalty: false,
  qrOrdering: false,
  onlineBooking: false,
};

async function qrSettings(tx: Transaction, outletId: string) {
  const features = (await getSetting(tx, outletId, "features")) ?? DEFAULT_FEATURES;
  const qr = (await getSetting(tx, outletId, "qr")) ?? { approveEveryRound: true };
  return { features, qr };
}

export async function loadQrPage(tx: Transaction, a: AdminCtx): Promise<AdminQrPage> {
  const [outlet] = await tx.execute<{ name: string }>(
    sql`select name from outlets where id = ${a.outletId}`,
  );
  const { features, qr } = await qrSettings(tx, a.outletId);
  const tables = await tx.execute<{
    id: string;
    name: string;
    area: string;
    qr_enabled: boolean;
    qr_token_version: number;
  }>(sql`
    select t.id, t.name, ar.name as area, t.qr_enabled, t.qr_token_version
    from dining_tables t join areas ar on ar.id = t.area_id
    where t.outlet_id = ${a.outletId} and t.archived_at is null
    order by ar.sort, ar.name, length(t.name), t.name`);
  return {
    outletName: outlet?.name ?? "",
    qrOrdering: features.qrOrdering,
    approveEveryRound: qr.approveEveryRound,
    tables: await Promise.all(
      tables.map(async (t) => {
        const url = tableUrl(t.id, t.qr_token_version);
        return {
          id: t.id,
          name: t.name,
          area: t.area,
          qrEnabled: t.qr_enabled,
          url,
          svg: await QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 1 }),
        };
      }),
    ),
  };
}

async function writeSetting<K extends "features" | "qr">(
  tx: Transaction,
  a: AdminCtx,
  key: K,
  value: Settings[K],
) {
  await tx.execute(sql`
    insert into settings (tenant_id, outlet_id, key, value, effective_from, created_by, updated_by)
    values (app_tenant_id(), ${a.outletId}, ${key}, ${JSON.stringify(value)}::jsonb, clock_timestamp(),
            ${a.user.id}, ${a.user.id})`);
}

/** FR-QR-01: QR ordering on or off for the outlet, and whether every round needs a waiter. */
export async function saveQrSettings(
  tx: Transaction,
  a: AdminCtx,
  input: { qrOrdering: boolean; approveEveryRound: boolean },
) {
  const before = await qrSettings(tx, a.outletId);
  if (before.features.qrOrdering !== input.qrOrdering)
    await writeSetting(tx, a, "features", { ...before.features, qrOrdering: input.qrOrdering });
  if (before.qr.approveEveryRound !== input.approveEveryRound)
    await writeSetting(tx, a, "qr", { approveEveryRound: input.approveEveryRound });
  await writeAudit(tx, adminActor(a), {
    action: "settings.changed",
    entityType: "outlet",
    entityId: a.outletId,
    before: {
      qrOrdering: before.features.qrOrdering,
      approveEveryRound: before.qr.approveEveryRound,
    },
    after: input,
  });
}

async function lockTable(tx: Transaction, a: AdminCtx, tableId: string) {
  const [t] = await tx.execute<{ id: string; name: string; qr_enabled: boolean; v: number }>(sql`
    select id, name, qr_enabled, qr_token_version as v from dining_tables
    where id = ${tableId} and outlet_id = ${a.outletId} and archived_at is null
    for update`);
  if (!t) throw new HttpError(404, "not_found", "Table not found");
  return t;
}

export async function setTableQr(tx: Transaction, a: AdminCtx, tableId: string, on: boolean) {
  const t = await lockTable(tx, a, tableId);
  if (t.qr_enabled === on) return;
  await tx.execute(sql`
    update dining_tables set qr_enabled = ${on}, version = version + 1, updated_at = now(),
           updated_by = ${a.user.id}
    where id = ${tableId}`);
  await writeAudit(tx, adminActor(a), {
    action: "table.qr_changed",
    entityType: "table",
    entityId: tableId,
    before: { qrEnabled: t.qr_enabled },
    after: { qrEnabled: on },
  });
}

/** A new QR for the table: the printed card stops working (P2-QR §1). */
export async function rotateTableQr(tx: Transaction, a: AdminCtx, tableId: string) {
  const t = await lockTable(tx, a, tableId);
  await tx.execute(sql`
    update dining_tables set qr_token_version = qr_token_version + 1, version = version + 1,
           updated_at = now(), updated_by = ${a.user.id}
    where id = ${tableId}`);
  await writeAudit(tx, adminActor(a), {
    action: "table.qr_rotated",
    entityType: "table",
    entityId: tableId,
    before: { version: t.v },
    after: { version: t.v + 1 },
  });
}
