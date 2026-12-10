import "server-only";
import type {
  KdsCard,
  KdsLineState,
  KdsStation,
  KdsView,
  OrderKitchenView,
} from "@pos/contracts/kds";
import {
  canRecall,
  itemTotals,
  orderKitchenStatus,
  ticketStatusAfter,
  type TicketStatus,
} from "@pos/core/kitchen";
import { milliToQuantity, quantityToMilli } from "@pos/core/order";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { writeAudit } from "../audit";
import { auditActor, type SessionCtx } from "../auth/session";
import { badRequest, conflict, HttpError } from "../http";
import { getSetting } from "../settings";

/**
 * The kitchen display (docs/plans/M6.md; URS §7, W9). Tickets are created on
 * Send, void and move (lib/server/pos/orders.ts createTickets); this reads
 * them for a station and moves them New → Cooking → Ready → Completed. Every
 * change checks and bumps the ticket version (rule 15), which also fires
 * `kds.ticket.updated` to every screen of the outlet.
 */

const notFound = () => new HttpError(404, "not_found", "Kitchen card not found");
const trimQty = (q: string) => (q.includes(".") ? q.replace(/\.?0+$/, "") : q);
const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());

type StationRow = {
  id: string;
  name: string;
  auto_accept: boolean;
  amber_after_s: number;
  red_after_s: number;
  unaccepted_alert_s: number;
};

async function station(tx: Transaction, outletId: string, stationId: string | null) {
  const [row] = await tx.execute<StationRow>(sql`
    select id, name, auto_accept, amber_after_s, red_after_s, unaccepted_alert_s
    from stations
    where outlet_id = ${outletId} and archived_at is null and mode <> 'printer_only'
      ${stationId ? sql`and id = ${stationId}` : sql``}
    order by sort, code limit 1`);
  if (!row) throw new HttpError(404, "not_found", "Station not found");
  return row;
}

const toStation = (r: StationRow): KdsStation => ({
  id: r.id,
  name: r.name,
  autoAccept: r.auto_accept,
  amberAfterS: r.amber_after_s,
  redAfterS: r.red_after_s,
  unacceptedAlertS: r.unaccepted_alert_s,
});

/** One station's screen: open cards (sent in the last day) and those completed in the last 12 h. */
export async function loadKds(
  tx: Transaction,
  s: SessionCtx,
  stationId: string | null,
): Promise<KdsView> {
  const st = await station(tx, s.outletId, stationId ?? s.device.stationId);
  const stations = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from stations
    where outlet_id = ${s.outletId} and archived_at is null and mode <> 'printer_only'
    order by sort, code`);
  const tickets = await tx.execute<{
    id: string;
    version: number;
    kind: KdsCard["kind"];
    status: KdsCard["status"];
    table_label: string;
    order_id: string;
    order_number: number;
    order_type: KdsCard["orderType"];
    waiter: string | null;
    guests: number | null;
    sent_at: Date | string;
    accepted_by: string | null;
    accepted_at: Date | string | null;
    estimate_min: number | null;
    ready_at: Date | string | null;
    completed_at: Date | string | null;
  }>(sql`
    select kt.id, kt.version, kt.kind, kt.status, kt.table_label, kt.order_id, o.number as order_number,
           o.type as order_type, wu.name as waiter, o.guests, kt.created_at as sent_at,
           au.name as accepted_by, kt.accepted_at, kt.estimate_min, kt.ready_at, kt.completed_at
    from kitchen_tickets kt
    join orders o on o.id = kt.order_id
    left join order_rounds r on r.id = kt.round_id
    left join users wu on wu.id = coalesce(o.waiter_id, r.sent_by)
    left join users au on au.id = kt.accepted_by
    where kt.station_id = ${st.id} and kt.outlet_id = ${s.outletId}
      and ((kt.status <> 'completed'
            and (kt.created_at > now() - interval '24 hours'
                 -- Older cards stay while their order is open: it can't be paid until they're done.
                 or exists (select 1 from kitchen_ticket_lines x join order_lines y on y.id = x.order_line_id
                            join orders z on z.id = y.order_id
                            where x.ticket_id = kt.id and z.status in ('open', 'bill_printed'))))
           or kt.completed_at > now() - interval '12 hours')
    order by kt.created_at, kt.id`);
  const ids = tickets.map((t) => t.id);
  const lines =
    ids.length === 0
      ? []
      : await tx.execute<{
          id: string;
          ticket_id: string;
          name: string;
          quantity: string;
          note: string | null;
          course: string | null;
          status: "pending" | "done" | "rejected" | "voided";
          line_status: string;
          rejected_reason: string | null;
          addons: string[];
        }>(sql`
          select ktl.id, ktl.ticket_id, ol.ticket_name as name, ktl.quantity::text, ol.note,
                 c.name as course, ktl.status, ol.status as line_status, ktl.rejected_reason,
                 coalesce((select array_agg(a.name order by a.id) from order_line_addons a
                           where a.line_id = ol.id), '{}') as addons
          from kitchen_ticket_lines ktl
          join order_lines ol on ol.id = ktl.order_line_id
          left join courses c on c.id = ol.course_id
          where ktl.ticket_id = any(${sql.param(ids)}::uuid[])
          order by c.sort nulls first, ol.sort, ktl.created_at`);
  const byTicket = new Map<string, KdsCard["lines"]>();
  for (const l of lines) {
    // A line voided after it was sent is struck through on its card (FR-KIT-06).
    const state: KdsLineState =
      l.status === "pending" && l.line_status === "voided" ? "voided" : l.status;
    byTicket.set(l.ticket_id, [
      ...(byTicket.get(l.ticket_id) ?? []),
      {
        id: l.id,
        name: l.name,
        quantity: trimQty(l.quantity),
        addons: l.addons,
        note: l.note,
        course: l.course,
        state,
        rejectedReason: l.rejected_reason,
      },
    ]);
  }
  const cards: KdsCard[] = tickets.map((t) => ({
    id: t.id,
    version: t.version,
    kind: t.kind,
    status: t.status,
    label: t.table_label,
    orderId: t.order_id,
    orderNumber: t.order_number,
    orderType: t.order_type,
    waiter: t.waiter,
    guests: t.guests,
    sentAt: iso(t.sent_at)!,
    acceptedBy: t.accepted_by,
    acceptedAt: iso(t.accepted_at),
    estimateMin: t.estimate_min,
    readyAt: iso(t.ready_at),
    completedAt: iso(t.completed_at),
    lines: byTicket.get(t.id) ?? [],
  }));

  const soldOut = await tx.execute<{ item_id: string; name: string }>(sql`
    select av.item_id, i.name
    from item_availability av
    join menu_items i on i.id = av.item_id
    join menu_categories c on c.id = i.category_id
    -- Each stall sees its own sold-out items (owner 2026-12-10).
    where av.outlet_id = ${s.outletId} and av.sold_out
      and coalesce(i.station_id, c.default_station_id) = ${st.id}
    order by i.name`);
  const items = await tx.execute<{ item_id: string; name: string }>(sql`
    select i.id as item_id, i.name
    from menu_items i join menu_categories c on c.id = i.category_id
    where i.outlet_id = ${s.outletId} and i.active and i.archived_at is null and not i.is_combo
      and coalesce(i.station_id, c.default_station_id) = ${st.id}
    order by i.name`);
  const kds = await getSetting(tx, s.outletId, "kds");
  const reasons = await getSetting(tx, s.outletId, "reasons");
  const [now] = await tx.execute<{ now: Date | string }>(sql`select now() as now`);

  return {
    station: toStation(st),
    stations: [...stations],
    now: iso(now!.now)!,
    cards,
    totals: itemTotals(
      cards
        .filter((c) => c.kind === "new" || c.kind === "addon")
        .map((c) => ({
          status: c.status,
          lines: c.lines.map((l) => ({
            name: l.name,
            qtyMilli: quantityToMilli(l.quantity),
            state: l.state,
          })),
        })),
    ).map((t) => ({ name: t.name, quantity: milliToQuantity(t.qtyMilli) })),
    soldOut: soldOut.map((r) => ({ itemId: r.item_id, name: r.name })),
    items: items.map((r) => ({ itemId: r.item_id, name: r.name })),
    estimateChoicesMin: kds?.estimateChoicesMin ?? [10, 15, 20, 30],
    recallWindowMin: kds?.recallWindowMin ?? 30,
    rejectReasons: reasons?.reject ?? ["Other"],
  };
}

type Locked = {
  id: string;
  version: number;
  kind: KdsCard["kind"];
  status: TicketStatus;
  order_id: string;
  table_label: string;
  completed_at: Date | string | null;
};

/** The ticket, locked, at the version the screen showed (rule 15). */
async function lockTicket(
  tx: Transaction,
  s: SessionCtx,
  ticketId: string,
  version: number,
): Promise<Locked> {
  const [t] = await tx.execute<Locked>(sql`
    select id, version, kind, status, order_id, table_label, completed_at
    from kitchen_tickets where id = ${ticketId} and outlet_id = ${s.outletId}
    for update`);
  if (!t) throw notFound();
  if (t.version !== version)
    throw conflict(`${t.table_label} changed on another screen. Reloaded.`);
  return t;
}

async function setTicket(
  tx: Transaction,
  s: SessionCtx,
  t: Locked,
  set: ReturnType<typeof sql>,
  action: string,
  after: Record<string, unknown>,
) {
  await tx.execute(sql`
    update kitchen_tickets set ${set}, version = version + 1, updated_by = ${s.user.id}, updated_at = now()
    where id = ${t.id}`);
  await writeAudit(tx, auditActor(s), {
    action,
    entityType: "kitchen_ticket",
    entityId: t.id,
    before: { status: t.status },
    after: { label: t.table_label, ...after },
  });
}

/** FR-KIT-13: Accept with an optional estimate; New → Cooking. */
export async function acceptTicket(
  tx: Transaction,
  s: SessionCtx,
  ticketId: string,
  input: { version: number; estimateMin: number | null },
) {
  const t = await lockTicket(tx, s, ticketId, input.version);
  if (t.kind === "cancel" || t.kind === "moved") throw conflict("Tap OK to clear this notice.");
  if (t.status !== "new") throw conflict(`${t.table_label} is already accepted.`);
  await setTicket(
    tx,
    s,
    t,
    sql`status = 'cooking', accepted_by = ${s.user.id}, accepted_at = now(), estimate_min = ${input.estimateMin}`,
    "kds.accepted",
    { estimateMin: input.estimateMin },
  );
}

/** Ticks (or unticks) one item; the card goes Ready when every live item is done. */
export async function tickLine(
  tx: Transaction,
  s: SessionCtx,
  ticketId: string,
  input: { version: number; lineId: string; done: boolean },
) {
  const t = await lockTicket(tx, s, ticketId, input.version);
  if (t.status !== "cooking" && t.status !== "ready")
    throw conflict(t.status === "new" ? "Accept the order first." : "This card is completed.");
  const lines = await tx.execute<{ id: string; status: KdsLineState; line_status: string }>(sql`
    select ktl.id, ktl.status, ol.status as line_status
    from kitchen_ticket_lines ktl join order_lines ol on ol.id = ktl.order_line_id
    where ktl.ticket_id = ${t.id}`);
  const line = lines.find((l) => l.id === input.lineId);
  if (!line) throw badRequest("That item isn't on this card");
  if (line.status === "rejected" || line.status === "voided" || line.line_status === "voided")
    throw conflict("That item was cancelled.");
  await tx.execute(sql`
    update kitchen_ticket_lines
    set status = ${input.done ? "done" : "pending"}, done_at = ${input.done ? sql`now()` : null},
        updated_by = ${s.user.id}, updated_at = now()
    where id = ${line.id}`);
  const states = lines.map((l): KdsLineState =>
    l.id === line.id
      ? input.done
        ? "done"
        : "pending"
      : l.line_status === "voided" && l.status === "pending"
        ? "voided"
        : l.status,
  );
  const next = ticketStatusAfter(t.status, states);
  await setTicket(
    tx,
    s,
    t,
    next === "ready" && t.status !== "ready"
      ? sql`status = 'ready', ready_at = now()`
      : next === "cooking" && t.status === "ready"
        ? sql`status = 'cooking', ready_at = null`
        : sql`status = ${next}`,
    input.done ? "kds.item_done" : "kds.item_undone",
    { lineId: line.id, status: next },
  );
}

/** Finish: every item done at once; Cooking → Ready (owner request 2026-12-10). */
export async function finishTicket(
  tx: Transaction,
  s: SessionCtx,
  ticketId: string,
  input: { version: number },
) {
  const t = await lockTicket(tx, s, ticketId, input.version);
  if (t.kind === "cancel" || t.kind === "moved") throw conflict("Tap OK to clear this notice.");
  if (t.status !== "cooking")
    throw conflict(
      t.status === "new" ? "Accept the order first." : `${t.table_label} is already finished.`,
    );
  await tx.execute(sql`
    update kitchen_ticket_lines ktl set status = 'done', done_at = now(), updated_by = ${s.user.id}, updated_at = now()
    from order_lines ol
    where ktl.ticket_id = ${t.id} and ol.id = ktl.order_line_id and ktl.status = 'pending' and ol.status <> 'voided'`);
  await setTicket(tx, s, t, sql`status = 'ready', ready_at = now()`, "kds.finished", {});
}

/** Ready → Completed (served); notices (CANCEL, MOVED, nothing left to cook) clear from any status. */
export async function serveTicket(
  tx: Transaction,
  s: SessionCtx,
  ticketId: string,
  input: { version: number },
) {
  const t = await lockTicket(tx, s, ticketId, input.version);
  if (t.status === "completed") throw conflict(`${t.table_label} is already completed.`);
  // A card whose items were all cancelled or rejected clears like a notice.
  const [live] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n
    from kitchen_ticket_lines ktl join order_lines ol on ol.id = ktl.order_line_id
    where ktl.ticket_id = ${t.id} and ktl.status in ('pending', 'done') and ol.status <> 'voided'`);
  const notice = t.kind === "cancel" || t.kind === "moved" || live!.n === 0;
  if (!notice && t.status !== "ready") throw conflict("Finish every item first.");
  await setTicket(
    tx,
    s,
    t,
    // Clearing counts as the kitchen's acknowledgement (kitchen_tickets accept check).
    sql`status = 'completed', completed_at = now(), served_by = ${s.user.id},
        accepted_by = coalesce(accepted_by, ${s.user.id}), accepted_at = coalesce(accepted_at, now())`,
    notice ? "kds.notice_cleared" : "kds.served",
    {},
  );
}

/** FR-KIT-09: a completed card comes back to Ready within the recall window. */
export async function recallTicket(
  tx: Transaction,
  s: SessionCtx,
  ticketId: string,
  input: { version: number },
) {
  const t = await lockTicket(tx, s, ticketId, input.version);
  if (t.status !== "completed") throw conflict("Only completed cards can be recalled.");
  const kds = await getSetting(tx, s.outletId, "kds");
  const [now] = await tx.execute<{ now: Date | string }>(sql`select now() as now`);
  const completed = t.completed_at ? new Date(t.completed_at).getTime() : null;
  if (!canRecall(completed, new Date(now!.now).getTime(), kds?.recallWindowMin ?? 30))
    throw conflict("Too late to recall this card.");
  const notice = t.kind === "cancel" || t.kind === "moved";
  await setTicket(
    tx,
    s,
    t,
    notice
      ? sql`status = 'new', completed_at = null, recalled_at = now()`
      : sql`status = 'ready', completed_at = null, served_by = null, recalled_at = now()`,
    "kds.recalled",
    {},
  );
}

/** FR-KIT-15: before accepting, the chef rejects a line with a reason; the waiter sees it. */
export async function rejectLine(
  tx: Transaction,
  s: SessionCtx,
  ticketId: string,
  input: { version: number; lineId: string; reason: string },
) {
  const t = await lockTicket(tx, s, ticketId, input.version);
  if (t.status !== "new" || t.kind === "cancel" || t.kind === "moved")
    throw conflict("Lines can only be rejected before the order is accepted.");
  const [line] = await tx.execute<{ id: string; status: KdsLineState; order_line_id: string }>(sql`
    select id, status, order_line_id from kitchen_ticket_lines
    where id = ${input.lineId} and ticket_id = ${t.id}`);
  if (!line) throw badRequest("That item isn't on this card");
  if (line.status !== "pending") throw conflict("That item is already rejected or cancelled.");
  await tx.execute(sql`
    update kitchen_ticket_lines set status = 'rejected', rejected_reason = ${input.reason},
           updated_by = ${s.user.id}, updated_at = now()
    where id = ${line.id}`);
  // The order changes for the waiter (their device shows the rejected line).
  await tx.execute(sql`update orders set version = version + 1, updated_by = ${s.user.id}
                       where id = ${t.order_id}`);
  await setTicket(tx, s, t, sql`status = 'new'`, "kds.line_rejected", {
    orderLineId: line.order_line_id,
    reason: input.reason,
  });
}

/** FR-KIT-08: sold out from the kitchen; every order screen greys it out. */
export async function setSoldOut(
  tx: Transaction,
  s: SessionCtx,
  input: { itemId: string; soldOut: boolean },
) {
  const [item] = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from menu_items where id = ${input.itemId} and outlet_id = ${s.outletId}`);
  if (!item) throw new HttpError(404, "not_found", "Item not found");
  await tx.execute(sql`
    insert into item_availability (item_id, tenant_id, outlet_id, sold_out, sold_out_by, sold_out_at,
                                   created_by, updated_by)
    values (${item.id}, app_tenant_id(), ${s.outletId}, ${input.soldOut},
            ${input.soldOut ? s.user.id : null}, ${input.soldOut ? sql`now()` : null}, ${s.user.id}, ${s.user.id})
    on conflict (item_id) do update
    set sold_out = excluded.sold_out, sold_out_by = excluded.sold_out_by, sold_out_at = excluded.sold_out_at,
        version = item_availability.version + 1, updated_by = excluded.updated_by, updated_at = now()`);
  await writeAudit(tx, auditActor(s), {
    action: input.soldOut ? "item.sold_out" : "item.back_in_stock",
    entityType: "menu_item",
    entityId: item.id,
    after: { name: item.name, soldOut: input.soldOut },
  });
}

type OrderTicket = {
  order_id: string;
  kind: KdsCard["kind"];
  status: TicketStatus;
  station: string;
  estimate_min: number | null;
  accepted_at: Date | string | null;
  sent_at: Date | string;
  /** Some of this order's items on the card are not done yet. */
  pending: boolean;
};

/**
 * The cooking cards (NEW and ADD-ON) behind each order, found through the
 * lines on the order now, so lines moved or merged to another table bring
 * their cards along (FR-TBL-07, -08). A card counts only while it has
 * something live to make for that order, and only at a station with a
 * screen: a printer-only station has no screen to move it on.
 */
async function cookingTickets(
  tx: Transaction,
  orderIds: readonly string[],
): Promise<OrderTicket[]> {
  if (orderIds.length === 0) return [];
  return tx.execute<OrderTicket>(sql`
    select ol.order_id, kt.kind, kt.status, st.name as station, kt.estimate_min, kt.accepted_at,
           kt.created_at as sent_at, bool_or(ktl.status = 'pending') as pending
    from kitchen_tickets kt
    join stations st on st.id = kt.station_id
    join kitchen_ticket_lines ktl on ktl.ticket_id = kt.id
    join order_lines ol on ol.id = ktl.order_line_id
    where ol.order_id = any(${sql.param([...orderIds])}::uuid[])
      and kt.kind in ('new', 'addon') and st.mode <> 'printer_only'
      and ktl.status in ('pending', 'done') and ol.status <> 'voided'
    group by ol.order_id, kt.id, st.name
    order by kt.created_at, kt.id`);
}

/** A card not accepted yet, or cooking with some of this order's items not done. */
const stillMaking = (t: OrderTicket) => t.status === "new" || (t.status === "cooking" && t.pending);

/**
 * What the waiter sees for each order (FR-KIT-13; docs/plans/M6.md): the
 * kitchen status per station and overall, and the lines a station rejected.
 */
export async function kitchenOf(
  tx: Transaction,
  orderIds: readonly string[],
): Promise<{
  views: Map<string, OrderKitchenView>;
  rejected: Map<string, string>;
}> {
  const views = new Map<string, OrderKitchenView>();
  const rejected = new Map<string, string>();
  if (orderIds.length === 0) return { views, rejected };
  const tickets = await cookingTickets(tx, orderIds);
  for (const id of orderIds) {
    const own = tickets.filter((t) => t.order_id === id);
    views.set(id, {
      status: orderKitchenStatus(own),
      // Owner 2026-12-10: an order is paid only once the kitchen has finished it.
      preparing: own.some(stillMaking),
      ready: [...new Set(own.filter((t) => t.status === "ready").map((t) => t.station))],
      stations: own.map((t) => ({
        station: t.station,
        status: t.status,
        estimateMin: t.estimate_min,
        acceptedAt: iso(t.accepted_at),
        sentAt: iso(t.sent_at)!,
      })),
    });
  }
  const lines = await tx.execute<{ order_line_id: string; reason: string }>(sql`
    select ktl.order_line_id, ktl.rejected_reason as reason
    from kitchen_ticket_lines ktl join order_lines ol on ol.id = ktl.order_line_id
    where ol.order_id = any(${sql.param([...orderIds])}::uuid[]) and ktl.status = 'rejected'`);
  for (const l of lines) rejected.set(l.order_line_id, l.reason);
  return { views, rejected };
}

/** Owner 2026-12-10: the orders the kitchen is still making something for (no payment yet). */
export async function preparingOrders(
  tx: Transaction,
  orderIds: readonly string[],
): Promise<Set<string>> {
  const tickets = await cookingTickets(tx, orderIds);
  return new Set(tickets.filter(stillMaking).map((t) => t.order_id));
}
