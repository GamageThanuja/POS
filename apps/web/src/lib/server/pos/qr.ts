import "server-only";
import type { PosQrList } from "@pos/contracts/qr";
import type { QrOrderLine } from "@pos/db/schema";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { writeAudit } from "../audit";
import type { SessionCtx } from "../auth/session";
import { auditActor } from "../auth/session";
import { conflict, HttpError } from "../http";
import { getSetting } from "../settings";
import {
  actorOf,
  bumpVersion,
  lockOrder,
  openTableOrder,
  orderLabel,
  resolveLines,
  sendRound,
  type Actor,
} from "./orders";

/**
 * QR orders on the staff side (docs/plans/P2-QR.md §2, §5; FR-QR-04, -07; D2).
 * Guests only write a request row; staff turn it into a round. A guest may order
 * from a free table (owner 2026-12-11): the waiter checks someone sits there and
 * accepts it, which opens the table's order. With `qr.approveEveryRound` off,
 * later orders of the seating are "queued" and sent by whichever POS or kitchen
 * screen loads the QR list next, credited to the waiter who accepted the first.
 * Lines are repriced from the menu like every POS round.
 */

/** A request from a free table that nobody accepted is dropped after this long. */
const UNSEATED_HOURS = 2;

const notFound = () => new HttpError(404, "not_found", "QR order not found");

type QrRow = {
  id: string;
  table_id: string;
  order_id: string | null;
  status: string;
  lines: QrOrderLine[];
};

/** Sends a QR order's lines as a round on its order. */
async function sendQrRound(tx: Transaction, a: Actor, qr: QrRow) {
  // From a free table: open the table's order first (or join one opened since).
  const seat = qr.order_id
    ? { id: qr.order_id, created: false, number: null }
    : await openTableOrder(tx, a, qr.table_id);
  const o = await lockOrder(tx, a, seat.id, null);
  const [pl] = await tx.execute<{ price_list_id: string | null }>(
    sql`select price_list_id from orders where id = ${o.id}`,
  );
  const lines = await resolveLines(
    tx,
    a.outletId,
    o.type,
    pl?.price_list_id ?? null,
    qr.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      quantity: String(l.quantity),
      addonOptionIds: l.addonOptionIds,
      comboItemIds: [],
      note: l.note,
    })),
  );
  const round = await sendRound(tx, a, { id: o.id, label: orderLabel(o) }, lines, "qr");
  await bumpVersion(tx, a, o.id);
  await tx.execute(sql`
    update qr_orders set status = 'sent', round_id = ${round.id}, order_id = ${o.id},
           decided_by = coalesce(decided_by, ${a.userId}),
           decided_at = coalesce(decided_at, now()), updated_at = now(), updated_by = ${a.userId}
    where id = ${qr.id}`);
  return { orderId: o.id, round: round.number, lines: lines.length, opened: seat.created };
}

async function rejectRow(tx: Transaction, id: string, reason: string, by: string | null) {
  await tx.execute(sql`
    update qr_orders set status = 'rejected', reject_reason = ${reason.slice(0, 140)},
           decided_by = ${by}, decided_at = now(), updated_at = now(), updated_by = ${by}
    where id = ${id}`);
}

/**
 * Sends queued QR orders and closes requests whose table has been paid or voided.
 * Each queued order runs in a savepoint: a sold-out item rejects that order only.
 */
export async function processQueuedQr(tx: Transaction, outletId: string): Promise<void> {
  const rows = await tx.execute<
    QrRow & { order_status: string | null; approver: string | null; stale: boolean }
  >(sql`
    select q.id, q.table_id, q.order_id, q.status, q.lines, o.status as order_status,
           q.created_at < now() - make_interval(hours => ${UNSEATED_HOURS}) as stale,
           (select p.decided_by from qr_orders p
            where p.order_id = q.order_id and p.status = 'sent' and p.decided_by is not null
            order by p.decided_at limit 1) as approver
    from qr_orders q left join orders o on o.id = q.order_id
    where q.outlet_id = ${outletId} and q.status in ('pending', 'queued')
    order by q.created_at
    for update of q skip locked`);
  for (const r of rows) {
    if (!r.order_id) {
      // From a free table: it waits for a waiter, or lapses if nobody took it.
      if (r.stale) await rejectRow(tx, r.id, "No waiter confirmed this order", null);
      else if (r.status === "queued")
        await tx.execute(sql`update qr_orders set status = 'pending' where id = ${r.id}`);
      continue;
    }
    if (r.order_status !== "open" && r.order_status !== "bill_printed") {
      await rejectRow(tx, r.id, "The table's bill was closed", null);
      continue;
    }
    if (r.status !== "queued") continue;
    if (!r.approver) {
      // Nobody approved this seating yet (e.g. the earlier one was rejected): ask a waiter.
      await tx.execute(sql`update qr_orders set status = 'pending' where id = ${r.id}`);
      continue;
    }
    const a: Actor = { outletId, userId: r.approver };
    try {
      const sent = await tx.transaction((sp) => sendQrRound(sp, a, r));
      const [t] = await tx.execute<{ tenant_id: string }>(
        sql`select tenant_id from qr_orders where id = ${r.id}`,
      );
      await writeAudit(
        tx,
        { tenantId: t!.tenant_id, outletId, userId: r.approver, deviceId: null, requestId: null },
        {
          action: "qr.sent",
          entityType: "order",
          entityId: sent.orderId,
          after: { qrOrderId: r.id, round: sent.round, lines: sent.lines, approved: "earlier" },
        },
      );
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      await rejectRow(tx, r.id, e.message, null);
    }
  }
  // Calls from a table whose bill is closed are finished too.
  await tx.execute(sql`
    update table_calls c set done_at = now(), updated_at = now()
    from orders o
    where o.id = c.order_id and c.outlet_id = ${outletId} and c.done_at is null
      and o.status not in ('open', 'bill_printed')`);
}

/** What waits for staff: pending QR orders and open table calls (W5 "QR orders"). */
export async function listQr(tx: Transaction, s: SessionCtx): Promise<PosQrList> {
  await processQueuedQr(tx, s.outletId);
  const features = await getSetting(tx, s.outletId, "features");
  const orders = await tx.execute<{
    id: string;
    order_id: string | null;
    table_id: string;
    table_name: string;
    created_at: string;
    preview_minor: string;
    guest_note: string | null;
    lines: QrOrderLine[];
  }>(sql`
    select q.id, q.order_id, q.table_id, t.name as table_name, q.created_at::text as created_at,
           q.preview_minor::text as preview_minor, q.guest_note, q.lines
    from qr_orders q join dining_tables t on t.id = q.table_id
    where q.outlet_id = ${s.outletId} and q.status = 'pending'
    order by q.created_at`);
  const itemIds = [...new Set(orders.flatMap((o) => o.lines.map((l) => l.itemId)))];
  const optionIds = [...new Set(orders.flatMap((o) => o.lines.flatMap((l) => l.addonOptionIds)))];
  const names = new Map(
    (
      await tx.execute<{ id: string; name: string }>(sql`
        select id, name from menu_items where id = any(${sql.param(itemIds)}::uuid[])
        union all
        select id, name from addon_options where id = any(${sql.param(optionIds)}::uuid[])`)
    ).map((r) => [r.id, r.name]),
  );
  const calls = await tx.execute<{
    id: string;
    table_id: string;
    table_name: string;
    kind: "waiter" | "bill";
    created_at: string;
  }>(sql`
    select c.id, c.table_id, t.name as table_name, c.kind, c.created_at::text as created_at
    from table_calls c join dining_tables t on t.id = c.table_id
    where c.outlet_id = ${s.outletId} and c.done_at is null
    order by c.created_at`);
  return {
    enabled: features?.qrOrdering ?? false,
    orders: orders.map((o) => ({
      id: o.id,
      orderId: o.order_id,
      tableId: o.table_id,
      tableName: o.table_name,
      status: "pending",
      createdAt: new Date(o.created_at).toISOString(),
      previewMinor: o.preview_minor,
      note: o.guest_note,
      lines: o.lines.map((l) => ({
        name: names.get(l.itemId) ?? "Item no longer on the menu",
        quantity: l.quantity,
        addons: l.addonOptionIds.map((id) => names.get(id) ?? "?"),
        note: l.note ?? null,
      })),
    })),
    calls: calls.map((c) => ({
      id: c.id,
      tableId: c.table_id,
      tableName: c.table_name,
      kind: c.kind,
      createdAt: new Date(c.created_at).toISOString(),
    })),
  };
}

async function lockPending(tx: Transaction, s: SessionCtx, id: string) {
  const [q] = await tx.execute<QrRow>(sql`
    select id, table_id, order_id, status, lines from qr_orders
    where id = ${id} and outlet_id = ${s.outletId}
    for update`);
  if (!q) throw notFound();
  return q;
}

/** A waiter approves a guest's order: it goes to the kitchen as a round (D2). */
export async function approveQr(tx: Transaction, s: SessionCtx, id: string): Promise<void> {
  const q = await lockPending(tx, s, id);
  if (q.status === "sent") return; // a double tap
  if (q.status !== "pending") throw conflict("This QR order was already handled.");
  const sent = await sendQrRound(tx, actorOf(s), q);
  await writeAudit(tx, auditActor(s), {
    action: "qr.approved",
    entityType: "order",
    entityId: sent.orderId,
    after: { qrOrderId: id, round: sent.round, lines: sent.lines, openedTable: sent.opened },
  });
}

export async function rejectQr(
  tx: Transaction,
  s: SessionCtx,
  id: string,
  reason: string,
): Promise<void> {
  const q = await lockPending(tx, s, id);
  if (q.status === "rejected") return;
  if (q.status !== "pending") throw conflict("This QR order was already handled.");
  await rejectRow(tx, id, reason, s.user.id);
  await writeAudit(tx, auditActor(s), {
    action: "qr.rejected",
    entityType: q.order_id ? "order" : "qr_order",
    entityId: q.order_id ?? id,
    after: { qrOrderId: id, reason },
  });
}

/** A staff member went to the table (FR-QR-07). */
export async function finishCall(tx: Transaction, s: SessionCtx, id: string): Promise<void> {
  const [c] = await tx.execute<{ id: string }>(sql`
    update table_calls set done_by = ${s.user.id}, done_at = now(), updated_at = now(),
           updated_by = ${s.user.id}
    where id = ${id} and outlet_id = ${s.outletId} and done_at is null
    returning id`);
  if (!c) {
    const [exists] = await tx.execute(
      sql`select 1 from table_calls where id = ${id} and outlet_id = ${s.outletId}`,
    );
    if (!exists) throw new HttpError(404, "not_found", "Call not found");
  }
}
