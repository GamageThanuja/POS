import "server-only";
import type { OrderType, PosArea, PosTable } from "@pos/contracts/pos";
import { kitchenOf } from "../kds/kds";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { writeAudit } from "../audit";
import { auditActor, type SessionCtx } from "../auth/session";
import { badRequest, conflict } from "../http";
import {
  billDiscount,
  bumpVersion,
  actorOf,
  createTickets,
  freeTable,
  lockOrder,
  notFound,
  openDay,
  orderLabel,
  totalsOf,
  type LockedOrder,
} from "./orders";
import { orderNumber } from "@pos/core/numbering";
import { getSetting } from "../settings";

/**
 * The floor plan and table operations (URS §4; FR-TBL-01..-12). Moving work
 * between tables moves order lines between orders inside one transaction;
 * both orders are locked in id order so two terminals can't deadlock. The
 * kitchen gets a MOVED ticket for what was already sent (FR-TBL-12).
 */

export async function loadFloor(tx: Transaction, outletId: string): Promise<PosArea[]> {
  const rows = await tx.execute<{
    area_id: string;
    area_name: string;
    grid_w: number;
    grid_h: number;
    id: string;
    name: string;
    seats: number;
    status: PosTable["status"];
    current_order_id: string | null;
    shape: PosTable["shape"];
    x: number;
    y: number;
    w: number;
    h: number;
    primary_table: string | null;
    order_number: number | null;
    order_type: "dine_in" | "takeaway" | "delivery" | null;
    delivery_charge_minor: string | null;
    guests: number | null;
    waiter_id: string | null;
    waiter_name: string | null;
    opened_at: Date | string | null;
  }>(sql`
    select a.id as area_id, a.name as area_name, a.grid_w, a.grid_h,
           t.id, t.name, t.seats, t.status, t.current_order_id, t.shape, t.x, t.y, t.w, t.h,
           case when o.table_id is distinct from t.id then pt.name end as primary_table,
           o.number as order_number, o.type as order_type,
           o.delivery_charge_minor::text as delivery_charge_minor, o.guests,
           o.waiter_id, u.name as waiter_name, o.opened_at
    from areas a
    join dining_tables t on t.area_id = a.id and t.archived_at is null
    left join orders o on o.id = t.current_order_id
    left join dining_tables pt on pt.id = o.table_id
    left join users u on u.id = o.waiter_id
    where a.outlet_id = ${outletId} and a.archived_at is null
    order by a.sort, a.name, length(t.name), t.name`);

  const running = new Map<string, { id: string; type: OrderType; delivery_charge_minor: string }>();
  for (const r of rows)
    if (r.current_order_id && r.order_type)
      running.set(r.current_order_id, {
        id: r.current_order_id,
        type: r.order_type,
        delivery_charge_minor: r.delivery_charge_minor ?? "0",
      });
  const totalsById = await totalsOf(tx, outletId, [...running.values()]);
  const totals = new Map([...totalsById].map(([id, t]) => [id, t.totalMinor.toString()]));
  const kitchen = (await kitchenOf(tx, [...running.keys()])).views;

  const areas: PosArea[] = [];
  for (const r of rows) {
    let area = areas.find((a) => a.id === r.area_id);
    if (!area) {
      area = { id: r.area_id, name: r.area_name, gridW: r.grid_w, gridH: r.grid_h, tables: [] };
      areas.push(area);
    }
    area.tables.push({
      id: r.id,
      name: r.name,
      seats: r.seats,
      status: r.status,
      currentOrderId: r.current_order_id,
      shape: r.shape,
      x: r.x,
      y: r.y,
      w: r.w,
      h: r.h,
      order:
        r.current_order_id && r.order_number !== null
          ? {
              number: r.order_number,
              totalMinor: totals.get(r.current_order_id) ?? "0",
              guests: r.guests,
              waiterId: r.waiter_id,
              waiterName: r.waiter_name,
              openedAt: new Date(r.opened_at!).toISOString(),
              kitchen: kitchen.get(r.current_order_id)?.status ?? null,
              kitchenReady: kitchen.get(r.current_order_id)?.ready ?? [],
            }
          : null,
      linkedTo: r.primary_table,
    });
  }
  return areas;
}

type TableRow = {
  id: string;
  name: string;
  status: PosTable["status"];
  current_order_id: string | null;
};

async function lockTable(tx: Transaction, s: SessionCtx, tableId: string): Promise<TableRow> {
  const [t] = await tx.execute<TableRow>(sql`
    select id, name, status, current_order_id from dining_tables
    where id = ${tableId} and outlet_id = ${s.outletId} and archived_at is null
    for update`);
  if (!t) throw notFound("Table");
  return t;
}

/** Locks two orders in id order (no deadlock between two terminals). */
async function lockPair(
  tx: Transaction,
  s: SessionCtx,
  source: { id: string; version: number },
  targetId: string,
): Promise<[LockedOrder, LockedOrder]> {
  if (source.id === targetId) throw badRequest("That table is already on this order.");
  if (source.id < targetId) {
    const a = await lockOrder(tx, s, source.id, source.version);
    return [a, await lockOrder(tx, s, targetId, null)];
  }
  const b = await lockOrder(tx, s, targetId, null);
  return [await lockOrder(tx, s, source.id, source.version), b];
}

function dineInOnly(o: LockedOrder) {
  if (o.type !== "dine_in") throw badRequest("Only dine-in orders sit at tables.");
}

/** Moves lines (and their combo parts) to another order and tells the kitchen. */
async function moveLinesTo(
  tx: Transaction,
  s: SessionCtx,
  from: LockedOrder,
  to: { id: string; label: string },
  lineIds: readonly string[] | null,
): Promise<number> {
  const moved = await tx.execute<{
    id: string;
    station_id: string | null;
    quantity: string;
  }>(sql`
    update order_lines set order_id = ${to.id}, updated_by = ${s.user.id}
    where order_id = ${from.id} and status <> 'voided'
      and (${lineIds === null}
           or id = any(${sql.param([...(lineIds ?? [])])}::uuid[])
           or parent_line_id = any(${sql.param([...(lineIds ?? [])])}::uuid[]))
    returning id, station_id, quantity::text`);
  // FR-TBL-12: "MOVED TO TABLE x" for what the kitchen already has.
  await createTickets(
    tx,
    actorOf(s),
    to,
    null,
    "moved",
    moved.map((l) => ({ id: l.id, stationId: l.station_id, quantity: l.quantity })),
  );
  return moved.length;
}

async function noBillDiscount(tx: Transaction, o: LockedOrder) {
  if (await billDiscount(tx, o.id))
    throw conflict(`Order ${o.number} has a bill discount. Remove it first.`);
}

/** Closes an order whose lines all went to another one, and frees its tables. */
async function closeMerged(tx: Transaction, s: SessionCtx, from: LockedOrder, intoId: string) {
  await tx.execute(sql`
    update orders set status = 'merged', merged_into_order_id = ${intoId}, closed_at = now(),
           version = version + 1, updated_by = ${s.user.id}
    where id = ${from.id}`);
  await tx.execute(sql`
    update bills set status = 'replaced', updated_by = ${s.user.id}
    where order_id = ${from.id} and kind = 'pre_bill' and status = 'open'`);
  await freeTable(tx, s, from);
}

/**
 * FR-TBL-07: the whole order (lines, guests) moves to another table. On a
 * free table the order just changes table; on an occupied one its lines join
 * that table's order and this order closes as merged.
 */
export async function transferOrder(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: { version: number; tableId: string },
): Promise<string> {
  const target = await lockTable(tx, s, input.tableId);
  if (target.current_order_id) {
    const [from, into] = await lockPair(
      tx,
      s,
      { id: orderId, version: input.version },
      target.current_order_id,
    );
    dineInOnly(from);
    await noBillDiscount(tx, from);
    const n = await moveLinesTo(tx, s, from, { id: into.id, label: orderLabel(into) }, null);
    await tx.execute(sql`
      update orders set guests = nullif(coalesce(guests, 0) + coalesce(${from.guests}, 0), 0)
      where id = ${into.id}`);
    await closeMerged(tx, s, from, into.id);
    await bumpVersion(tx, s, into.id);
    await writeAudit(tx, auditActor(s), {
      action: "table.transferred",
      entityType: "order",
      entityId: from.id,
      before: { table: from.table_name },
      after: { table: target.name, mergedInto: into.number, lines: n },
    });
    return into.id;
  }

  const from = await lockOrder(tx, s, orderId, input.version);
  dineInOnly(from);
  await tx.execute(sql`
    update dining_tables set status = 'free', current_order_id = null, version = version + 1,
           updated_by = ${s.user.id}
    where id = ${from.table_id} and current_order_id = ${from.id}`);
  await tx.execute(sql`
    update dining_tables set status = ${from.status === "bill_printed" ? "bill_printed" : "occupied"},
           current_order_id = ${from.id}, version = version + 1, updated_by = ${s.user.id}
    where id = ${target.id}`);
  await tx.execute(sql`update orders set table_id = ${target.id} where id = ${from.id}`);
  const lines = await tx.execute<{ id: string; station_id: string | null; quantity: string }>(sql`
    select id, station_id, quantity::text from order_lines where order_id = ${from.id} and status <> 'voided'`);
  await createTickets(
    tx,
    actorOf(s),
    { id: from.id, label: `Table ${target.name}` },
    null,
    "moved",
    lines.map((l) => ({ id: l.id, stationId: l.station_id, quantity: l.quantity })),
  );
  await bumpVersion(tx, s, from.id);
  await writeAudit(tx, auditActor(s), {
    action: "table.transferred",
    entityType: "order",
    entityId: from.id,
    before: { table: from.table_name },
    after: { table: target.name },
  });
  return from.id;
}

/**
 * FR-TBL-08: selected lines go to another table: onto its order, or a new
 * order there when it is free. An order left with nothing closes as merged.
 */
export async function moveLines(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: { version: number; lineIds: string[]; tableId: string },
): Promise<string> {
  const target = await lockTable(tx, s, input.tableId);
  let from: LockedOrder;
  let into: { id: string; label: string; number: number };
  if (target.current_order_id) {
    const [a, b] = await lockPair(
      tx,
      s,
      { id: orderId, version: input.version },
      target.current_order_id,
    );
    from = a;
    into = { id: b.id, label: orderLabel(b), number: b.number };
  } else {
    from = await lockOrder(tx, s, orderId, input.version);
    dineInOnly(from);
    const dayId = await openDay(tx, s.outletId, s.user.id);
    const ordering = await getSetting(tx, s.outletId, "ordering");
    const [seq] = await tx.execute<{ n: number }>(
      sql`select app_next_number(${dayId}, 'order') as n`,
    );
    const number = orderNumber(ordering?.orderNumberStart ?? 1, seq!.n);
    const [row] = await tx.execute<{ id: string }>(sql`
      insert into orders (tenant_id, outlet_id, business_day_id, number, type, status, table_id, waiter_id,
                          price_list_id, delivery_charge_minor, created_by, updated_by)
      select app_tenant_id(), outlet_id, ${dayId}, ${number}, 'dine_in', 'open', ${target.id}, ${s.user.id},
             price_list_id, 0, ${s.user.id}, ${s.user.id}
      from orders where id = ${from.id}
      returning id`);
    await tx.execute(sql`
      update dining_tables set status = 'occupied', current_order_id = ${row!.id}, version = version + 1,
             updated_by = ${s.user.id}
      where id = ${target.id}`);
    into = { id: row!.id, label: `Table ${target.name}`, number };
  }
  dineInOnly(from);
  const own = await tx.execute<{ id: string; parent_line_id: string | null; status: string }>(sql`
    select id, parent_line_id, status from order_lines
    where order_id = ${from.id} and id = any(${sql.param(input.lineIds)}::uuid[])`);
  if (own.length !== input.lineIds.length || own.some((l) => l.status === "voided"))
    throw conflict("Some of these lines are no longer on the order. Reloaded.");
  if (own.some((l) => l.parent_line_id))
    throw badRequest("Move the whole combo, not one part of it.");

  const n = await moveLinesTo(tx, s, from, into, input.lineIds);
  const [left] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from order_lines where order_id = ${from.id} and status <> 'voided'`);
  if ((left?.n ?? 0) === 0) {
    await noBillDiscount(tx, from);
    await closeMerged(tx, s, from, into.id);
  } else {
    await bumpVersion(tx, s, from.id);
  }
  await bumpVersion(tx, s, into.id);
  await writeAudit(tx, auditActor(s), {
    action: "table.items_moved",
    entityType: "order",
    entityId: from.id,
    after: { toOrder: into.number, table: target.name, lines: n },
  });
  return from.id;
}

/**
 * FR-TBL-09: other tables join this order. A free table is linked; an
 * occupied one brings its order's lines along and that order closes as merged.
 */
export async function mergeTables(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: { version: number; tableIds: string[] },
): Promise<void> {
  let into = await lockOrder(tx, s, orderId, input.version);
  dineInOnly(into);
  const names: string[] = [];
  for (const tableId of [...new Set(input.tableIds)]) {
    const t = await lockTable(tx, s, tableId);
    if (t.current_order_id === into.id) continue;
    if (t.current_order_id) {
      const [a, b] = await lockPair(
        tx,
        s,
        { id: into.id, version: into.version },
        t.current_order_id,
      );
      const other = a.id === into.id ? b : a;
      into = a.id === into.id ? a : b;
      dineInOnly(other);
      await noBillDiscount(tx, other);
      await moveLinesTo(tx, s, other, { id: into.id, label: orderLabel(into) }, null);
      await tx.execute(sql`
        update orders set guests = nullif(coalesce(guests, 0) + coalesce(${other.guests}, 0), 0)
        where id = ${into.id}`);
      await closeMerged(tx, s, other, into.id);
    }
    await tx.execute(sql`
      update dining_tables set status = 'occupied', current_order_id = ${into.id}, version = version + 1,
             updated_by = ${s.user.id}
      where id = ${t.id}`);
    await tx.execute(sql`
      insert into table_links (tenant_id, order_id, table_id, created_by, updated_by)
      values (app_tenant_id(), ${into.id}, ${t.id}, ${s.user.id}, ${s.user.id})`);
    names.push(t.name);
  }
  await bumpVersion(tx, s, into.id);
  await writeAudit(tx, auditActor(s), {
    action: "table.merged",
    entityType: "order",
    entityId: into.id,
    after: { table: into.table_name, joined: names },
  });
}

/** FR-TBL-10: free a table opened by mistake: allowed only with nothing left on it. */
export async function releaseTable(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  version: number,
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, version);
  const [live] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from order_lines where order_id = ${o.id} and status <> 'voided'`);
  if ((live?.n ?? 0) > 0)
    throw conflict("Items were sent on this order. Void them or the order instead.");
  await tx.execute(sql`
    update orders set status = 'voided', void_reason = 'Released', voided_by = ${s.user.id},
           closed_at = now(), version = version + 1, updated_by = ${s.user.id}
    where id = ${o.id}`);
  await freeTable(tx, s, o);
  await writeAudit(tx, auditActor(s), {
    action: "table.released",
    entityType: "order",
    entityId: o.id,
    after: { table: o.table_name },
  });
}
