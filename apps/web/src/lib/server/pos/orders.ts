import "server-only";
import { localDate, nextBusinessDate } from "@pos/core/cash/day";
import { orderNumber } from "@pos/core/numbering";
import { newId } from "@pos/core/id";
import {
  quantityToMilli,
  unitPrice,
  validateAddons,
  validateCombo,
  type AddonError,
  type ComboError,
} from "@pos/core/order";
import {
  computeTotals,
  type Discount,
  type TotalsConfig,
  type TotalsResult,
} from "@pos/core/pricing";
import type {
  CreateOrder,
  LineInput,
  OpenOrderSummary,
  OrderLineView,
  OrderType,
  OrderView,
  TotalsView,
} from "@pos/contracts/pos";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { writeAudit } from "../audit";
import { authorize } from "../auth/permissions";
import { auditActor, type SessionCtx } from "../auth/session";
import { badRequest, conflict, HttpError } from "../http";
import { getSetting } from "../settings";
import { kitchenOf } from "../kds/kds";
import { checkPriceList, loadTotalsConfig, priceListFor } from "./config";
import { authorizeOpenItems } from "./adjust";
import { splitView } from "./bills";
import { loadAddonGroups, loadCombos } from "./menu";

/**
 * Orders on the simple POS (docs/plans/POS1.md; URS §6, FR-ORD-03, -04, -10,
 * -15, FR-VOID-01, -02). Every function runs inside the caller's tenant
 * transaction. Prices and totals are always read and computed here, never
 * taken from the client. Orders carry a version: a stale write is refused
 * with 409 and the screen reloads (CLAUDE.md rule 15).
 */

/** Who an order change is done by: the session user, or the waiter credited with a QR round. */
export interface Actor {
  outletId: string;
  userId: string;
}
export const actorOf = (s: SessionCtx): Actor => ({ outletId: s.outletId, userId: s.user.id });

export const notFound = (what = "Order") => new HttpError(404, "not_found", `${what} not found`);

// ── Business day ───────────────────────────────────────────────────────────

/**
 * The open business day, opening one on the first order (FR-CSH-10). Its date
 * never repeats (FR-CSH-12); it closes only at the Z report.
 */
export async function openDay(tx: Transaction, outletId: string, userId: string): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('business_day:' || ${outletId}))`);
  const [open] = await tx.execute<{ id: string }>(
    sql`select id from business_days where outlet_id = ${outletId} and status = 'open'`,
  );
  if (open) return open.id;
  const [last] = await tx.execute<{ d: string | null }>(
    sql`select max(business_date)::text as d from business_days where outlet_id = ${outletId}`,
  );
  const date = nextBusinessDate(localDate(new Date()), last?.d ?? null);
  const [row] = await tx.execute<{ id: string }>(sql`
    insert into business_days (tenant_id, outlet_id, business_date, created_by, updated_by)
    values (app_tenant_id(), ${outletId}, ${date}, ${userId}, ${userId})
    returning id`);
  return row!.id;
}

// ── Lines ──────────────────────────────────────────────────────────────────

interface ResolvedLine {
  id: string;
  itemId: string | null;
  parentLineId: string | null;
  isOpenItem: boolean;
  name: string;
  ticketName: string;
  stationId: string | null;
  courseId: string | null;
  taxGroupId: string;
  reportGroup: string;
  quantity: string;
  unitPriceMinor: bigint;
  note: string | null;
  addons: { optionId: string; groupName: string; name: string; priceMinor: bigint }[];
}

function addonMessage(e: AddonError, item: string): string {
  switch (e.code) {
    case "TOO_FEW":
      return `${item}: choose at least ${e.min} in ${e.groupName}`;
    case "TOO_MANY":
      return `${item}: choose at most ${e.max} in ${e.groupName}`;
    default:
      return `${item}: that add-on isn't available`;
  }
}

function comboMessage(e: ComboError, item: string): string {
  switch (e.code) {
    case "TOO_FEW":
      return `${item}: choose ${e.min} in ${e.groupName}`;
    case "TOO_MANY":
      return `${item}: choose at most ${e.max} in ${e.groupName}`;
    case "NO_GROUPS":
      return `${item}: this combo has no choices set up`;
    default:
      return `${item}: that choice isn't part of the combo`;
  }
}

type ItemRow = {
  id: string;
  name: string;
  ticket_name: string | null;
  price_minor: string;
  list_price: string | null;
  station_id: string | null;
  course_id: string | null;
  tax_group_id: string;
  report_group: string;
  is_combo: boolean;
  available: boolean;
  sold_out: boolean | null;
  addon_group_ids: string[];
};

async function loadItems(
  tx: Transaction,
  outletId: string,
  type: OrderType,
  priceListId: string | null,
  ids: readonly string[],
): Promise<Map<string, ItemRow>> {
  if (ids.length === 0) return new Map();
  const items = await tx.execute<ItemRow>(sql`
    select i.id, i.name, i.ticket_name, i.price_minor::text as price_minor,
           pli.price_minor::text as list_price,
           coalesce(i.station_id, c.default_station_id) as station_id,
           coalesce(i.course_id, c.default_course_id) as course_id,
           i.tax_group_id, c.report_group, i.is_combo,
           case ${type} when 'dine_in' then i.available_dine_in
                        when 'takeaway' then i.available_takeaway
                        else i.available_delivery end as available,
           av.sold_out,
           coalesce((select array_agg(mag.group_id order by mag.sort) from menu_item_addon_groups mag
                     where mag.item_id = i.id), '{}') as addon_group_ids
    from menu_items i
    join menu_categories c on c.id = i.category_id
    left join price_list_items pli on pli.item_id = i.id and pli.price_list_id = ${priceListId}
    left join item_availability av on av.item_id = i.id
    where i.id = any(${sql.param([...ids])}::uuid[]) and i.outlet_id = ${outletId}
      and i.active and i.archived_at is null and c.archived_at is null`);
  return new Map(items.map((i) => [i.id, i]));
}

/** Station and tax group of an open item must belong to this outlet / tenant. */
async function checkOpenItem(
  tx: Transaction,
  outletId: string,
  open: { stationId: string | null; taxGroupId: string },
) {
  const [ok] = await tx.execute<{ ok: boolean }>(sql`
    select exists (select 1 from tax_groups where id = ${open.taxGroupId})
       and (${open.stationId}::uuid is null or exists (
             select 1 from stations where id = ${open.stationId} and outlet_id = ${outletId}
               and archived_at is null)) as ok`);
  if (!ok?.ok) throw badRequest("Choose a valid station and tax group for the open item");
}

/**
 * Checks each line against the menu and prices it for the order's type and
 * price list. A combo comes back as its priced line followed by one line per
 * component (price 0, own station); an open item is taken as entered (FR-ORD-23).
 */
export async function resolveLines(
  tx: Transaction,
  outletId: string,
  type: OrderType,
  priceListId: string | null,
  inputs: readonly LineInput[],
): Promise<ResolvedLine[]> {
  const comboChoiceIds = inputs.flatMap((l) => l.comboItemIds ?? []);
  const ids = [
    ...new Set([...inputs.flatMap((l) => (l.itemId ? [l.itemId] : [])), ...comboChoiceIds]),
  ];
  const byId = await loadItems(tx, outletId, type, priceListId, ids);
  const groups = await loadAddonGroups(tx, outletId);
  const combos = inputs.some(
    (l) => (l.comboItemIds ?? []).length > 0 || byId.get(l.itemId ?? "")?.is_combo,
  )
    ? await loadCombos(tx, outletId)
    : {};

  const out: ResolvedLine[] = [];
  for (const l of inputs) {
    quantityToMilli(l.quantity);
    const note = l.note?.trim() || null;
    if (l.open) {
      await checkOpenItem(tx, outletId, l.open);
      out.push({
        id: l.id,
        itemId: null,
        parentLineId: null,
        isOpenItem: true,
        name: l.open.name.trim(),
        ticketName: l.open.name.trim(),
        stationId: l.open.stationId,
        courseId: null,
        taxGroupId: l.open.taxGroupId,
        reportGroup: "Open items",
        quantity: l.quantity,
        unitPriceMinor: BigInt(l.open.priceMinor),
        note,
        addons: [],
      });
      continue;
    }
    const item = byId.get(l.itemId!);
    if (!item) throw badRequest("An item on the order is no longer on the menu. Reload the menu.");
    if (!item.available) throw badRequest(`${item.name} isn't available for this order type`);
    if (item.sold_out) throw conflict(`${item.name} is sold out`);
    const base = BigInt(item.list_price ?? item.price_minor);

    if (item.is_combo) {
      const rules = (combos[item.id] ?? []).map((g) => ({
        ...g,
        choices: g.choices.map((c) => ({ itemId: c.itemId, extraMinor: BigInt(c.extraMinor) })),
      }));
      const combo = validateCombo(rules, l.comboItemIds ?? []);
      if (!combo.ok) throw badRequest(comboMessage(combo.error, item.name));
      out.push({
        id: l.id,
        itemId: item.id,
        parentLineId: null,
        isOpenItem: false,
        name: item.name,
        ticketName: item.ticket_name ?? item.name,
        // The combo line itself prints on the bill; its components go to the stations.
        stationId: null,
        courseId: null,
        taxGroupId: item.tax_group_id,
        reportGroup: item.report_group,
        quantity: l.quantity,
        unitPriceMinor: unitPrice(base, combo.value.extraMinor),
        note,
        addons: [],
      });
      for (const c of combo.value.components) {
        const part = byId.get(c.itemId);
        if (!part) throw badRequest(`${item.name}: a choice is no longer on the menu`);
        if (part.sold_out) throw conflict(`${part.name} is sold out`);
        out.push({
          id: newId(),
          itemId: part.id,
          parentLineId: l.id,
          isOpenItem: false,
          name: part.name,
          ticketName: part.ticket_name ?? part.name,
          stationId: part.station_id,
          courseId: part.course_id,
          taxGroupId: part.tax_group_id,
          reportGroup: part.report_group,
          quantity: l.quantity,
          unitPriceMinor: 0n,
          note,
          addons: [],
        });
      }
      continue;
    }

    if ((l.comboItemIds ?? []).length > 0) throw badRequest(`${item.name} isn't a combo`);
    // In the item's own group order (W5c), so add-ons print the way they were picked.
    const itemGroups = item.addon_group_ids.flatMap((id) => groups.filter((g) => g.id === id));
    const addons = validateAddons(itemGroups, l.addonOptionIds ?? []);
    if (!addons.ok) throw badRequest(addonMessage(addons.error, item.name));
    out.push({
      id: l.id,
      itemId: item.id,
      parentLineId: null,
      isOpenItem: false,
      name: item.name,
      ticketName: item.ticket_name ?? item.name,
      stationId: item.station_id,
      courseId: item.course_id,
      taxGroupId: item.tax_group_id,
      reportGroup: item.report_group,
      quantity: l.quantity,
      unitPriceMinor: unitPrice(base, addons.value.extraMinor),
      note,
      addons: addons.value.addons,
    });
  }
  return out;
}

/**
 * Saves the lines as a new round, sent (FR-ORD-03), with one kitchen ticket
 * per station for the KDS (FR-KIT-01, -02). All courses fire at once for now.
 */
export async function sendRound(
  tx: Transaction,
  a: Actor,
  order: { id: string; label: string },
  lines: readonly ResolvedLine[],
  source: "staff" | "qr" = "staff",
): Promise<{ id: string; number: number }> {
  const [round] = await tx.execute<{ id: string; number: number }>(sql`
    insert into order_rounds (tenant_id, order_id, number, sent_by, source, created_by, updated_by)
    values (app_tenant_id(), ${order.id},
            (select coalesce(max(number), 0) + 1 from order_rounds where order_id = ${order.id}),
            ${a.userId}, ${source}, ${a.userId}, ${a.userId})
    returning id, number`);
  const [sortRow] = await tx.execute<{ n: number }>(
    sql`select coalesce(max(sort), 0)::int as n from order_lines where order_id = ${order.id}`,
  );
  let sort = sortRow?.n ?? 0;
  for (const l of lines) {
    sort += 1;
    await tx.execute(sql`
      insert into order_lines (id, tenant_id, order_id, round_id, item_id, parent_line_id, name, ticket_name,
                               station_id, course_id, tax_group_id, report_group, quantity, unit_price_minor,
                               status, note, is_open_item, added_by, sent_at, sort, created_by, updated_by)
      values (${l.id}, app_tenant_id(), ${order.id}, ${round!.id}, ${l.itemId}, ${l.parentLineId}, ${l.name},
              ${l.ticketName}, ${l.stationId}, ${l.courseId}, ${l.taxGroupId}, ${l.reportGroup}, ${l.quantity},
              ${l.unitPriceMinor}, 'sent', ${l.note}, ${l.isOpenItem}, ${a.userId}, now(), ${sort},
              ${a.userId}, ${a.userId})`);
    for (const ad of l.addons) {
      await tx.execute(sql`
        insert into order_line_addons (tenant_id, line_id, option_id, group_name, name, price_minor, created_by, updated_by)
        values (app_tenant_id(), ${l.id}, ${ad.optionId}, ${ad.groupName}, ${ad.name}, ${ad.priceMinor}, ${a.userId}, ${a.userId})`);
    }
  }
  await createTickets(
    tx,
    a,
    order,
    round!.id,
    round!.number === 1 ? "new" : "addon",
    lines.map((l) => ({ id: l.id, stationId: l.stationId, quantity: l.quantity })),
  );
  return round!;
}

export async function createTickets(
  tx: Transaction,
  a: Actor,
  order: { id: string; label: string },
  roundId: string | null,
  kind: "new" | "addon" | "cancel" | "moved",
  lines: readonly { id: string; stationId: string | null; quantity: string }[],
) {
  const byStation = new Map<string, typeof lines>();
  for (const l of lines) {
    if (!l.stationId) continue;
    byStation.set(l.stationId, [...(byStation.get(l.stationId) ?? []), l]);
  }
  // FR-KIT-14: a station set to accept automatically (the Bar), or an outlet that
  // doesn't ask for acceptance, starts its cards at Cooking.
  const cooking = kind === "new" || kind === "addon";
  const ordering = cooking ? await getSetting(tx, a.outletId, "ordering") : undefined;
  const autoStations = new Set(
    cooking && byStation.size > 0
      ? (
          await tx.execute<{ id: string }>(sql`
            select id from stations
            where id = any(${sql.param([...byStation.keys()])}::uuid[])
              and (auto_accept or ${ordering?.requireKitchenAcceptance === false})`)
        ).map((r) => r.id)
      : [],
  );
  for (const [stationId, stationLines] of byStation) {
    const auto = autoStations.has(stationId);
    const [ticket] = await tx.execute<{ id: string }>(sql`
      insert into kitchen_tickets (tenant_id, outlet_id, order_id, station_id, round_id, kind, table_label,
                                   status, accepted_by, accepted_at, created_by, updated_by)
      values (app_tenant_id(), ${a.outletId}, ${order.id}, ${stationId}, ${roundId}, ${kind}, ${order.label},
              ${auto ? "cooking" : "new"}, ${auto ? a.userId : null}, ${auto ? sql`now()` : null},
              ${a.userId}, ${a.userId})
      returning id`);
    for (const l of stationLines) {
      await tx.execute(sql`
        insert into kitchen_ticket_lines (tenant_id, ticket_id, order_line_id, quantity, status, created_by, updated_by)
        values (app_tenant_id(), ${ticket!.id}, ${l.id}, ${l.quantity}, ${kind === "cancel" ? "voided" : "pending"}, ${a.userId}, ${a.userId})`);
    }
  }
}

// ── Orders ─────────────────────────────────────────────────────────────────

/** "Table 5", "Takeaway · Amal", or "Takeaway · Order 1024" when there is no name. */
export function orderLabel(o: {
  type: OrderType;
  number: number;
  table_name: string | null;
  customer_name: string | null;
}): string {
  if (o.type === "dine_in") return `Table ${o.table_name ?? "?"}`;
  return `${o.type === "takeaway" ? "Takeaway" : "Delivery"} · ${o.customer_name ?? `Order ${o.number}`}`;
}

async function deliveryCharge(
  tx: Transaction,
  outletId: string,
  input: CreateOrder,
): Promise<bigint> {
  if (input.type !== "delivery") return 0n;
  const d = await getSetting(tx, outletId, "delivery");
  if (!d) return 0n;
  if (d.mode === "fixed") return BigInt(d.chargeMinor);
  const zone = d.zones.find((z) => z.name === input.deliveryZone);
  if (!zone) throw badRequest("Choose the delivery zone");
  return BigInt(zone.chargeMinor);
}

/**
 * Opens an order and sends its first round. The client's UUID makes it
 * idempotent: the same clientId returns the order already created.
 */
export async function createOrder(
  tx: Transaction,
  s: SessionCtx,
  input: CreateOrder,
  req: Request,
): Promise<string> {
  const [existing] = await tx.execute<{ id: string }>(
    sql`select id from orders where client_id = ${input.clientId}`,
  );
  if (existing) return existing.id;
  const openApprover = await authorizeOpenItems(tx, s, req, input.lines);
  if (input.priceListId)
    await authorize(tx, s, req, {
      permission: "order.price_list",
      subjectType: "order",
      subjectId: null,
      context: {},
      payload: { clientId: input.clientId, priceListId: input.priceListId },
    });

  let table: { id: string; name: string } | null = null;
  if (input.type === "dine_in") {
    const [t] = await tx.execute<{
      id: string;
      name: string;
      status: string;
      current_order_id: string | null;
    }>(sql`
      select id, name, status, current_order_id from dining_tables
      where id = ${input.tableId!} and outlet_id = ${s.outletId} and archived_at is null
      for update`);
    if (!t) throw notFound("Table");
    if (t.status !== "free")
      throw conflict(`Table ${t.name} already has an open order. Open it from the order list.`);
    table = { id: t.id, name: t.name };
  }

  const dayId = await openDay(tx, s.outletId, s.user.id);
  const ordering = await getSetting(tx, s.outletId, "ordering");
  const [seq] = await tx.execute<{ n: number }>(
    sql`select app_next_number(${dayId}, 'order') as n`,
  );
  const number = orderNumber(ordering?.orderNumberStart ?? 1, seq!.n);
  const priceListId = input.priceListId
    ? await checkPriceList(tx, s.outletId, input.priceListId)
    : await priceListFor(tx, s.outletId, input.type);
  const lines = await resolveLines(tx, s.outletId, input.type, priceListId, input.lines);
  const delivery = await deliveryCharge(tx, s.outletId, input);
  const customerName = input.type === "dine_in" ? null : (input.customerName ?? null);

  const [row] = await tx.execute<{ id: string }>(sql`
    insert into orders (tenant_id, outlet_id, business_day_id, number, type, status, fulfilment_status,
                        table_id, guests, waiter_id, customer_name, customer_phone, delivery_address,
                        price_list_id, delivery_charge_minor, client_id, created_by, updated_by)
    values (app_tenant_id(), ${s.outletId}, ${dayId}, ${number}, ${input.type}, 'open',
            ${input.type === "dine_in" ? null : "new"}, ${table?.id ?? null}, ${input.guests ?? null},
            ${s.user.id}, ${customerName}, ${input.customerPhone ?? null}, ${input.deliveryAddress ?? null},
            ${priceListId}, ${delivery}, ${input.clientId}, ${s.user.id}, ${s.user.id})
    returning id`);
  const orderId = row!.id;
  if (table) {
    await tx.execute(sql`
      update dining_tables set status = 'occupied', current_order_id = ${orderId},
             version = version + 1, updated_by = ${s.user.id}
      where id = ${table.id}`);
  }
  const label = orderLabel({
    type: input.type,
    number,
    table_name: table?.name ?? null,
    customer_name: customerName,
  });
  await sendRound(tx, actorOf(s), { id: orderId, label }, lines);
  await writeAudit(tx, auditActor(s), {
    action: "order.created",
    entityType: "order",
    entityId: orderId,
    approverId: openApprover,
    after: { number, type: input.type, table: table?.name ?? null, lines: lines.length },
  });
  return orderId;
}

/**
 * The open order of a table, or a new dine-in order on it when the table is free
 * (owner 2026-12-11: accepting a guest's QR order seats the table). Locks the
 * table, so two accepts at once share one order. The new order has no lines yet.
 */
export async function openTableOrder(
  tx: Transaction,
  a: Actor,
  tableId: string,
): Promise<{ id: string; created: boolean; number: number | null }> {
  const [t] = await tx.execute<{ status: string; current_order_id: string | null }>(sql`
    select status, current_order_id from dining_tables
    where id = ${tableId} and outlet_id = ${a.outletId} and archived_at is null
    for update`);
  if (!t) throw notFound("Table");
  if (t.current_order_id) return { id: t.current_order_id, created: false, number: null };
  if (t.status !== "free") throw conflict("This table isn't free. Open it from the floor plan.");

  const dayId = await openDay(tx, a.outletId, a.userId);
  const ordering = await getSetting(tx, a.outletId, "ordering");
  const [seq] = await tx.execute<{ n: number }>(
    sql`select app_next_number(${dayId}, 'order') as n`,
  );
  const number = orderNumber(ordering?.orderNumberStart ?? 1, seq!.n);
  const priceListId = await priceListFor(tx, a.outletId, "dine_in");
  const [row] = await tx.execute<{ id: string }>(sql`
    insert into orders (tenant_id, outlet_id, business_day_id, number, type, status, table_id,
                        waiter_id, price_list_id, delivery_charge_minor, created_by, updated_by)
    values (app_tenant_id(), ${a.outletId}, ${dayId}, ${number}, 'dine_in', 'open', ${tableId},
            ${a.userId}, ${priceListId}, 0, ${a.userId}, ${a.userId})
    returning id`);
  await tx.execute(sql`
    update dining_tables set status = 'occupied', current_order_id = ${row!.id},
           version = version + 1, updated_by = ${a.userId}
    where id = ${tableId}`);
  return { id: row!.id, created: true, number };
}

export type LockedOrder = {
  id: string;
  number: number;
  type: OrderType;
  status: string;
  version: number;
  business_day_id: string;
  table_id: string | null;
  table_name: string | null;
  customer_name: string | null;
  delivery_charge_minor: string;
  guests: number | null;
};

/**
 * Locks the order; refuses another outlet's order, a closed order and a stale
 * version. While the bill is split only paying a part and undoing the split
 * may touch it (`split: true`).
 */
export async function lockOrder(
  tx: Transaction,
  s: Pick<SessionCtx, "outletId">,
  orderId: string,
  version: number | null,
  opts: { split?: boolean } = {},
): Promise<LockedOrder> {
  const [o] = await tx.execute<LockedOrder>(sql`
    select o.id, o.number, o.type, o.status, o.version, o.business_day_id, o.table_id,
           t.name as table_name, o.customer_name, o.delivery_charge_minor::text as delivery_charge_minor,
           o.guests
    from orders o left join dining_tables t on t.id = o.table_id
    where o.id = ${orderId} and o.outlet_id = ${s.outletId}
    for update of o`);
  if (!o) throw notFound();
  if (o.status !== "open" && o.status !== "bill_printed")
    throw conflict(`Order ${o.number} is already ${o.status.replace("_", " ")}.`);
  if (version !== null && o.version !== version) {
    const [by] = await tx.execute<{ name: string }>(sql`
      select u.name from orders o join users u on u.id = o.updated_by where o.id = ${orderId}`);
    throw conflict(`Order ${o.number} was changed${by ? ` by ${by.name}` : ""}. Reloaded.`);
  }
  if (!opts.split) {
    const [split] = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from bills
      where order_id = ${o.id} and kind = 'pre_bill' and status = 'open' and split_part is not null`);
    if ((split?.n ?? 0) > 0)
      throw conflict(`The bill of order ${o.number} is split. Undo the split to change the order.`);
  }
  return o;
}

/**
 * Records a change to the order. A printed pre-bill no longer matches it
 * (FR-BIL-01), so the order and its table go back to open / occupied.
 */
export async function bumpVersion(tx: Transaction, s: SessionCtx | Actor, orderId: string) {
  const userId = "user" in s ? s.user.id : s.userId;
  const [o] = await tx.execute<{ was: string; table_id: string | null }>(sql`
    update orders o set version = o.version + 1, updated_by = ${userId},
           status = case when o.status = 'bill_printed' then 'open' else o.status end
    from orders old where o.id = ${orderId} and old.id = o.id
    returning old.status as was, o.table_id`);
  if (o?.was === "bill_printed" && o.table_id)
    await tx.execute(sql`
      update dining_tables set status = 'occupied', version = version + 1, updated_by = ${userId}
      where current_order_id = ${orderId} and status = 'bill_printed'`);
}

/** Adds and sends another round (FR-ORD-03). Line ids make a retried send a no-op. */
export async function addLines(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: { version: number; lines: LineInput[] },
  req: Request,
): Promise<void> {
  const ids = input.lines.map((l) => l.id);
  const known = await tx.execute<{ id: string; order_id: string }>(
    sql`select id, order_id from order_lines where id = any(${sql.param(ids)}::uuid[])`,
  );
  if (known.length === ids.length && known.every((k) => k.order_id === orderId)) return;
  if (known.length > 0) throw conflict("Some of these lines were already sent. Reload the order.");

  const o = await lockOrder(tx, s, orderId, input.version);
  const openApprover = await authorizeOpenItems(tx, s, req, input.lines);
  const [pl] = await tx.execute<{ price_list_id: string | null }>(
    sql`select price_list_id from orders where id = ${orderId}`,
  );
  const lines = await resolveLines(tx, s.outletId, o.type, pl?.price_list_id ?? null, input.lines);
  const round = (await sendRound(tx, actorOf(s), { id: o.id, label: orderLabel(o) }, lines)).number;
  await bumpVersion(tx, s, o.id);
  await writeAudit(tx, auditActor(s), {
    action: "order.round_sent",
    entityType: "order",
    entityId: o.id,
    approverId: openApprover,
    after: { round, lines: lines.length },
  });
}

/** FR-VOID-01, -02: a sent line, with reason, "already made?" and who approved. */
export async function voidLine(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: { version: number; lineId: string; reason: string; made: boolean },
  approverId: string | null,
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, input.version);
  const [line] = await tx.execute<
    VoidableLine & { status: string; parent_line_id: string | null }
  >(sql`
    select id, name, quantity::text, unit_price_minor::text, status, station_id, parent_line_id
    from order_lines where id = ${input.lineId} and order_id = ${o.id}
    for update`);
  if (!line) throw notFound("Line");
  if (line.status === "voided") throw conflict(`${line.name} is already voided.`);
  if (line.parent_line_id) throw badRequest("Void the whole combo, not one part of it.");
  // A combo goes with its components (their CANCEL tickets reach their stations).
  const parts = await tx.execute<VoidableLine>(sql`
    select id, name, quantity::text, unit_price_minor::text, station_id
    from order_lines where parent_line_id = ${line.id} and status <> 'voided'
    for update`);
  await recordVoid(tx, s, o, [line, ...parts], input.reason, input.made, approverId);
  await bumpVersion(tx, s, o.id);
  await writeAudit(tx, auditActor(s), {
    action: "order.line_voided",
    entityType: "order_line",
    entityId: line.id,
    approverId,
    before: { status: line.status },
    after: {
      orderId: o.id,
      name: line.name,
      quantity: line.quantity,
      reason: input.reason,
      made: input.made,
    },
  });
  // Owner 2026-12-09: voiding the last item closes the now-empty order (same reason and
  // approval, one transaction) and frees its table, so the cart starts fresh.
  const [left] = await tx.execute<{ live: number; billed: number }>(sql`
    select (select count(*)::int from order_lines where order_id = ${o.id} and status <> 'voided') as live,
           -- A printed pre-bill doesn't hold the order open; split parts and paid parts do.
           (select count(*)::int from bills where order_id = ${o.id} and status in ('open', 'paid')
              and not (kind = 'pre_bill' and split_part is null)) as billed`);
  if (left && left.live === 0 && left.billed === 0) {
    await closeVoided(tx, s, o, input.reason);
    await writeAudit(tx, auditActor(s), {
      action: "order.voided",
      entityType: "order",
      entityId: o.id,
      approverId,
      before: { status: "open" },
      after: {
        status: "voided",
        reason: input.reason,
        made: input.made,
        lines: 0,
        lastLine: line.id,
      },
    });
  }
}

type VoidableLine = {
  id: string;
  name: string;
  quantity: string;
  unit_price_minor: string;
  station_id: string | null;
};

async function recordVoid(
  tx: Transaction,
  s: SessionCtx,
  o: LockedOrder,
  lines: readonly VoidableLine[],
  reason: string,
  made: boolean,
  approverId: string | null,
) {
  for (const l of lines) {
    const value = (BigInt(l.unit_price_minor) * quantityToMilli(l.quantity) + 500n) / 1000n;
    await tx.execute(sql`
      insert into voids (tenant_id, outlet_id, business_day_id, order_line_id, quantity, value_minor,
                         reason_code, made, requested_by, approved_by, created_by, updated_by)
      values (app_tenant_id(), ${s.outletId}, ${o.business_day_id}, ${l.id}, ${l.quantity}, ${value},
              ${reason}, ${made}, ${s.user.id}, ${approverId}, ${s.user.id}, ${s.user.id})`);
    await tx.execute(sql`
      update order_lines set status = 'voided', updated_by = ${s.user.id} where id = ${l.id}`);
  }
  // The kitchen sees a CANCEL ticket for what it was already sent (FR-KIT-05).
  await createTickets(
    tx,
    actorOf(s),
    { id: o.id, label: orderLabel(o) },
    null,
    "cancel",
    lines.map((l) => ({ id: l.id, stationId: l.station_id, quantity: l.quantity })),
  );
}

/** W5b "Void order": every remaining line is voided and the table is freed. */
export async function voidOrder(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: { version: number; reason: string; made: boolean },
  approverId: string | null,
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, input.version);
  const lines = await tx.execute<{
    id: string;
    name: string;
    quantity: string;
    unit_price_minor: string;
    station_id: string | null;
  }>(sql`
    select id, name, quantity::text, unit_price_minor::text, station_id
    from order_lines where order_id = ${o.id} and status <> 'voided'
    for update`);
  await recordVoid(tx, s, o, lines, input.reason, input.made, approverId);
  await closeVoided(tx, s, o, input.reason);
  await writeAudit(tx, auditActor(s), {
    action: "order.voided",
    entityType: "order",
    entityId: o.id,
    approverId,
    before: { status: "open" },
    after: { status: "voided", reason: input.reason, made: input.made, lines: lines.length },
  });
}

/** The order closes as voided; a printed pre-bill no longer stands and the tables are freed. */
async function closeVoided(tx: Transaction, s: SessionCtx, o: LockedOrder, reason: string) {
  await tx.execute(sql`
    update orders set status = 'voided', void_reason = ${reason}, voided_by = ${s.user.id},
           closed_at = now(), version = version + 1, updated_by = ${s.user.id}
    where id = ${o.id}`);
  await tx.execute(sql`
    update bills set status = 'replaced', updated_by = ${s.user.id}
    where order_id = ${o.id} and kind = 'pre_bill' and status = 'open'`);
  await freeTable(tx, s, o);
}

export async function freeTable(
  tx: Transaction,
  s: SessionCtx,
  o: { id: string; table_id: string | null },
) {
  // Every table the order sits at, joined ones too (FR-TBL-09).
  await tx.execute(sql`
    update dining_tables set status = 'free', current_order_id = null,
           version = version + 1, updated_by = ${s.user.id}
    where current_order_id = ${o.id}`);
  await tx.execute(sql`
    update table_links set unlinked_at = now(), updated_by = ${s.user.id}
    where order_id = ${o.id} and unlinked_at is null`);
}

// ── Reading ────────────────────────────────────────────────────────────────

export function totalsView(
  t: Pick<
    TotalsResult,
    | "subtotalMinor"
    | "discountMinor"
    | "lineDiscountMinor"
    | "billDiscountMinor"
    | "serviceChargeMinor"
    | "taxes"
    | "exclusiveTaxMinor"
    | "deliveryChargeMinor"
    | "roundingMinor"
    | "totalMinor"
  >,
): TotalsView {
  return {
    subtotalMinor: t.subtotalMinor.toString(),
    discountMinor: t.discountMinor.toString(),
    lineDiscountMinor: t.lineDiscountMinor.toString(),
    billDiscountMinor: t.billDiscountMinor.toString(),
    serviceChargeMinor: t.serviceChargeMinor.toString(),
    taxes: t.taxes
      .filter((x) => x.baseMinor > 0n)
      .map((x) => ({
        id: x.id,
        name: x.name,
        inclusive: x.inclusive,
        amountMinor: x.amountMinor.toString(),
      })),
    exclusiveTaxMinor: t.exclusiveTaxMinor.toString(),
    deliveryChargeMinor: t.deliveryChargeMinor.toString(),
    roundingMinor: t.roundingMinor.toString(),
    totalMinor: t.totalMinor.toString(),
  };
}

export type LineRow = {
  id: string;
  item_id: string | null;
  parent_line_id: string | null;
  is_open_item: boolean;
  price_overridden: boolean;
  discount_kind: "percent" | "amount" | null;
  discount_value: string | null;
  discount_reason: string | null;
  seat: number | null;
  course_name: string | null;
  name: string;
  quantity: string;
  unit_price_minor: string;
  tax_group_id: string;
  note: string | null;
  status: OrderLineView["status"];
  round_number: number | null;
  report_group: string;
  addons: { name: string; priceMinor: string }[];
};

export async function orderLines(tx: Transaction, orderId: string): Promise<LineRow[]> {
  return linesOf(tx, [orderId]);
}

/** Lines of several orders in one query (the open orders list). */
async function linesOf(
  tx: Transaction,
  orderIds: readonly string[],
): Promise<(LineRow & { order_id: string })[]> {
  if (orderIds.length === 0) return [];
  return tx.execute<LineRow & { order_id: string }>(sql`
    select l.order_id, l.id, l.item_id, l.parent_line_id, l.is_open_item, l.price_overridden, l.discount_kind,
           l.discount_value, l.discount_reason, l.seat, c.name as course_name,
           l.name, l.quantity::text as quantity, l.unit_price_minor::text as unit_price_minor,
           l.tax_group_id, l.note, l.status, r.number as round_number, l.report_group,
           coalesce((select json_agg(json_build_object('name', a.name, 'priceMinor', a.price_minor::text) order by a.id)
                     from order_line_addons a where a.line_id = l.id), '[]') as addons
    from order_lines l
    left join order_rounds r on r.id = l.round_id
    left join courses c on c.id = l.course_id
    where l.order_id = any(${sql.param([...orderIds])}::uuid[])
    order by l.sort, l.created_at`);
}

export function toDiscount(
  kind: "percent" | "amount" | null,
  value: string | null,
): Discount | null {
  if (!kind || value === null) return null;
  return kind === "percent"
    ? { kind: "percent", percent: value }
    : { kind: "amount", amountMinor: BigInt(value) };
}

type BillDiscountRow = { kind: "percent" | "amount"; value: string; reason_code: string };

export async function billDiscount(
  tx: Transaction,
  orderId: string,
): Promise<BillDiscountRow | null> {
  const [d] = await tx.execute<BillDiscountRow>(sql`
    select kind, value, reason_code from discounts
    where order_id = ${orderId} and order_line_id is null and removed_at is null`);
  return d ?? null;
}

/** The bill's totals over the order's lines that are not voided (URS §9), with its discounts. */
export async function orderTotals(
  tx: Transaction,
  outletId: string,
  o: { id: string; type: OrderType; delivery_charge_minor: string },
  lines: readonly LineRow[],
  preloaded?: { config: TotalsConfig; bill: BillDiscountRow | null },
): Promise<TotalsResult> {
  const config = preloaded?.config ?? (await loadTotalsConfig(tx, outletId));
  const bill = preloaded ? preloaded.bill : await billDiscount(tx, o.id);
  return computeTotals({
    orderType: o.type,
    lines: lines
      .filter((l) => l.status !== "voided")
      .map((l) => ({
        id: l.id,
        qtyMilli: quantityToMilli(l.quantity),
        unitPriceMinor: BigInt(l.unit_price_minor),
        taxGroupId: l.tax_group_id,
        discount: toDiscount(l.discount_kind, l.discount_value),
      })),
    billDiscount: bill ? toDiscount(bill.kind, bill.value) : null,
    deliveryChargeMinor: BigInt(o.delivery_charge_minor),
    config,
  });
}

export async function loadOrder(
  tx: Transaction,
  outletId: string,
  orderId: string,
): Promise<OrderView> {
  const [o] = await tx.execute<{
    id: string;
    number: number;
    type: OrderType;
    status: OrderView["status"];
    version: number;
    table_id: string | null;
    table_name: string | null;
    guests: number | null;
    customer_name: string | null;
    customer_phone: string | null;
    delivery_address: string | null;
    delivery_charge_minor: string;
    opened_at: Date | string;
    opened_by: string | null;
    price_list_id: string | null;
    price_list_name: string | null;
  }>(sql`
    select o.id, o.number, o.type, o.status, o.version, o.table_id, t.name as table_name, o.guests,
           o.customer_name, o.customer_phone, o.delivery_address,
           o.delivery_charge_minor::text as delivery_charge_minor, o.opened_at, u.name as opened_by,
           o.price_list_id, pl.name as price_list_name
    from orders o
    left join dining_tables t on t.id = o.table_id
    left join users u on u.id = o.created_by
    left join price_lists pl on pl.id = o.price_list_id
    where o.id = ${orderId} and o.outlet_id = ${outletId}`);
  if (!o) throw notFound();
  const lines = await orderLines(tx, o.id);
  const totals = await orderTotals(tx, outletId, o, lines);
  const byLine = new Map(totals.lines.map((l) => [l.id, l]));
  const bill = await billDiscount(tx, o.id);
  const kitchen = await kitchenOf(tx, [o.id]);
  return {
    id: o.id,
    number: o.number,
    type: o.type,
    status: o.status,
    version: o.version,
    table: o.table_id ? { id: o.table_id, name: o.table_name! } : null,
    guests: o.guests,
    customerName: o.customer_name,
    customerPhone: o.customer_phone,
    deliveryAddress: o.delivery_address,
    openedAt: new Date(o.opened_at).toISOString(),
    openedBy: o.opened_by,
    lines: lines.map((l) => ({
      id: l.id,
      itemId: l.item_id,
      name: l.name,
      quantity: l.quantity.replace(/\.?0+$/, ""),
      unitPriceMinor: l.unit_price_minor,
      grossMinor: (
        byLine.get(l.id)?.grossMinor ??
        (BigInt(l.unit_price_minor) * quantityToMilli(l.quantity) + 500n) / 1000n
      ).toString(),
      taxGroupId: l.tax_group_id,
      addons: l.addons,
      note: l.note,
      status: l.status,
      roundNumber: l.round_number,
      parentLineId: l.parent_line_id,
      isOpenItem: l.is_open_item,
      priceOverridden: l.price_overridden,
      discount:
        l.discount_kind && l.discount_value !== null
          ? { kind: l.discount_kind, value: l.discount_value, reason: l.discount_reason ?? "" }
          : null,
      discountMinor: (
        (byLine.get(l.id)?.lineDiscountMinor ?? 0n) + (byLine.get(l.id)?.billDiscountMinor ?? 0n)
      ).toString(),
      lineDiscountMinor: (byLine.get(l.id)?.lineDiscountMinor ?? 0n).toString(),
      seat: l.seat,
      courseName: l.course_name,
      kitchenRejected: kitchen.rejected.get(l.id) ?? null,
    })),
    totals: totalsView(totals),
    billDiscount: bill ? { kind: bill.kind, value: bill.value, reason: bill.reason_code } : null,
    priceList:
      o.price_list_id && o.price_list_name
        ? { id: o.price_list_id, name: o.price_list_name }
        : null,
    linkedTables: await tx
      .execute<{ id: string; name: string }>(
        sql`
      select t.id, t.name from table_links l join dining_tables t on t.id = l.table_id
      where l.order_id = ${o.id} and l.unlinked_at is null order by t.name`,
      )
      .then((r) => [...r]),
    preBillPrinted: o.status === "bill_printed",
    splits: await splitView(tx, o.id),
    kitchen: kitchen.views.get(o.id)!,
  };
}

/** Running orders of the outlet, oldest first (any terminal can pick one up). */
export async function listOpenOrders(
  tx: Transaction,
  outletId: string,
): Promise<OpenOrderSummary[]> {
  const rows = await tx.execute<{
    id: string;
    number: number;
    type: OrderType;
    table_name: string | null;
    customer_name: string | null;
    delivery_charge_minor: string;
    opened_at: Date | string;
    version: number;
  }>(sql`
    select o.id, o.number, o.type, t.name as table_name, o.customer_name,
           o.delivery_charge_minor::text as delivery_charge_minor, o.opened_at, o.version
    from orders o left join dining_tables t on t.id = o.table_id
    where o.outlet_id = ${outletId} and o.status in ('open', 'bill_printed')
    order by o.opened_at`);
  const totalsById = await totalsOf(tx, outletId, rows);
  const kitchen = await kitchenOf(
    tx,
    rows.map((r) => r.id),
  );
  const out: OpenOrderSummary[] = [];
  for (const r of rows) {
    const totals = totalsById.get(r.id)!;
    out.push({
      id: r.id,
      number: r.number,
      type: r.type,
      label: orderLabel(r),
      totalMinor: totals.totalMinor.toString(),
      openedAt: new Date(r.opened_at).toISOString(),
      version: r.version,
      kitchen: kitchen.views.get(r.id)?.status ?? null,
      kitchenReady: kitchen.views.get(r.id)?.ready ?? [],
    });
  }
  return out;
}

/** Totals of many orders with a fixed number of queries (open orders list, floor plan). */
export async function totalsOf(
  tx: Transaction,
  outletId: string,
  orders: readonly { id: string; type: OrderType; delivery_charge_minor: string }[],
): Promise<Map<string, TotalsResult>> {
  const ids = orders.map((o) => o.id);
  const out = new Map<string, TotalsResult>();
  if (ids.length === 0) return out;
  const config = await loadTotalsConfig(tx, outletId);
  const lines = await linesOf(tx, ids);
  const discounts = await tx.execute<BillDiscountRow & { order_id: string }>(sql`
    select order_id, kind, value, reason_code from discounts
    where order_id = any(${sql.param(ids)}::uuid[]) and order_line_id is null
      and removed_at is null`);
  for (const o of orders) {
    out.set(
      o.id,
      await orderTotals(
        tx,
        outletId,
        o,
        lines.filter((l) => l.order_id === o.id),
        { config, bill: discounts.find((d) => d.order_id === o.id) ?? null },
      ),
    );
  }
  return out;
}
