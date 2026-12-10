import "server-only";
import type {
  GuestAddonGroup,
  GuestClosedReason,
  GuestOrderInput,
  GuestView,
  TableCallKind,
} from "@pos/contracts/qr";
import { QR_LIMITS } from "@pos/contracts/qr";
import { unitPrice, validateAddons, type AddonGroupRule } from "@pos/core/order";
import { guestKitchenStatus, guestLineAmount, qrOrderStatus } from "@pos/core/qr";
import type { Transaction } from "@pos/db";
import { verifyTableToken } from "@pos/security/qr";
import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { getDb } from "./db";
import { badRequest, GuestError } from "./http";

/**
 * The guest's side of QR ordering (docs/plans/P2-QR.md §2, §3; URS FR-QR-02 … -10).
 * Runs as pos_guest: it can read the menu and its own table's current order and
 * add QR orders and calls, nothing else. Every transaction sets the tenant, the
 * table and the order, and the database's restrictive policies hold it to them.
 * Prices here are a preview only: staff reprice every line when it is sent.
 */

const gone = () =>
  new GuestError(404, "not_found", "This QR code is no longer valid. Please ask a waiter.");

interface TableCtx {
  tenantId: string;
  tableId: string;
  tableName: string;
  outletId: string;
  qrEnabled: boolean;
  orderId: string | null;
  orderStatus: string | null;
  priceListId: string | null;
}

/** Verifies the token and runs `fn` in one transaction scoped to the table's seating. */
export async function withTable<T>(
  token: string,
  fn: (tx: Transaction, t: TableCtx) => Promise<T>,
): Promise<T> {
  const claim = verifyTableToken(env().QR_TOKEN_SECRET, token);
  if (!claim) throw gone();
  return getDb().db.transaction(async (tx) => {
    const [hit] = await tx.execute<{ tenant_id: string | null }>(
      sql`select guest_table_tenant(${claim.tableId}) as tenant_id`,
    );
    if (!hit?.tenant_id) throw gone();
    await tx.execute(sql`
      select set_config('app.tenant_id', ${hit.tenant_id}, true),
             set_config('app.guest_table_id', ${claim.tableId}, true)`);
    const [t] = await tx.execute<{
      name: string;
      outlet_id: string;
      qr_enabled: boolean;
      qr_token_version: number;
      current_order_id: string | null;
      archived: boolean;
    }>(sql`
      select name, outlet_id, qr_enabled, qr_token_version, current_order_id,
             archived_at is not null as archived
      from dining_tables where id = ${claim.tableId}`);
    if (!t || t.archived || t.qr_token_version !== claim.version) throw gone();
    await tx.execute(
      sql`select set_config('app.guest_order_id', ${t.current_order_id ?? ""}, true)`,
    );
    const [o] = t.current_order_id
      ? await tx.execute<{ status: string; price_list_id: string | null }>(
          sql`select status, price_list_id from orders where id = ${t.current_order_id}`,
        )
      : [];
    return fn(tx, {
      tenantId: hit.tenant_id,
      tableId: claim.tableId,
      tableName: t.name,
      outletId: t.outlet_id,
      qrEnabled: t.qr_enabled,
      orderId: o ? t.current_order_id : null,
      orderStatus: o?.status ?? null,
      priceListId: o?.price_list_id ?? null,
    });
  });
}

async function setting<T>(tx: Transaction, outletId: string, key: "features" | "qr") {
  const [r] = await tx.execute<{ value: T | null }>(
    sql`select guest_setting(${outletId}, ${key}) as value`,
  );
  return r?.value ?? null;
}

/**
 * FR-QR-08: ordering needs QR on (outlet and table). Owner 2026-12-11: a free
 * table may order too; a waiter checks someone sits there and accepts it.
 */
async function closedReason(tx: Transaction, t: TableCtx): Promise<GuestClosedReason> {
  const features = await setting<{ qrOrdering?: boolean }>(tx, t.outletId, "features");
  if (!features?.qrOrdering || !t.qrEnabled) return "qr_off";
  if (t.orderId && t.orderStatus !== "open" && t.orderStatus !== "bill_printed")
    return "table_closed";
  return null;
}

/** The dine-in price list (the order's own once there is one), like the POS. */
async function priceList(tx: Transaction, t: TableCtx): Promise<string | null> {
  if (t.orderId) return t.priceListId;
  const [row] = await tx.execute<{ id: string }>(sql`
    select id from price_lists
    where outlet_id = ${t.outletId} and active and ('dine_in' = any(order_types) or is_default)
    order by ('dine_in' = any(order_types)) desc, is_default desc, code
    limit 1`);
  return row?.id ?? null;
}

type ItemRow = {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  price_minor: string;
  sold_out: boolean;
  addon_group_ids: string[];
};

/** Items a guest may order: active, dine-in, on the QR menu, not combos (combos stay with staff). */
async function loadItems(tx: Transaction, outletId: string, listId: string | null) {
  return tx.execute<ItemRow>(sql`
    select i.id, i.category_id, i.name, i.description,
           coalesce(pli.price_minor, i.price_minor)::text as price_minor,
           coalesce(av.sold_out, false) as sold_out,
           coalesce((select array_agg(mag.group_id order by mag.sort) from menu_item_addon_groups mag
                     where mag.item_id = i.id), '{}') as addon_group_ids
    from menu_items i
    join menu_categories c on c.id = i.category_id and c.archived_at is null
    left join price_list_items pli on pli.item_id = i.id and pli.price_list_id = ${listId}
    left join item_availability av on av.item_id = i.id
    where i.outlet_id = ${outletId} and i.active and i.archived_at is null
      and i.available_dine_in and i.available_qr and not i.is_combo
    order by c.sort, c.name, i.name`);
}

async function loadAddonRules(tx: Transaction, outletId: string): Promise<AddonGroupRule[]> {
  const rows = await tx.execute<{
    group_id: string;
    group_name: string;
    required: boolean;
    min_choices: number;
    max_choices: number;
    option_id: string | null;
    option_name: string | null;
    price_minor: string | null;
    active: boolean | null;
  }>(sql`
    select g.id as group_id, g.name as group_name, g.required, g.min_choices, g.max_choices,
           o.id as option_id, o.name as option_name, o.price_minor::text as price_minor, o.active
    from addon_groups g left join addon_options o on o.group_id = g.id
    where g.outlet_id = ${outletId}
    order by g.code, o.sort, o.name`);
  const byId = new Map<string, AddonGroupRule & { options: AddonGroupRule["options"][number][] }>();
  for (const r of rows) {
    let g = byId.get(r.group_id);
    if (!g) {
      g = {
        id: r.group_id,
        name: r.group_name,
        required: r.required,
        minChoices: r.min_choices,
        maxChoices: r.max_choices,
        options: [],
      };
      byId.set(r.group_id, g);
    }
    if (r.option_id)
      g.options.push({
        id: r.option_id,
        name: r.option_name!,
        priceMinor: BigInt(r.price_minor!),
        active: r.active === true,
      });
  }
  return [...byId.values()];
}

export async function loadGuestView(token: string): Promise<GuestView> {
  return withTable(token, async (tx, t) => {
    const [outlet] = await tx.execute<{ name: string }>(
      sql`select name from outlets where id = ${t.outletId}`,
    );
    const closed = await closedReason(tx, t);
    const items = await loadItems(tx, t.outletId, await priceList(tx, t));
    const rules = await loadAddonRules(tx, t.outletId);
    const usedGroups = new Set(items.flatMap((i) => i.addon_group_ids));
    const categories = await tx.execute<{ id: string; name: string }>(sql`
      select id, name from menu_categories
      where outlet_id = ${t.outletId} and archived_at is null order by sort, name`);

    // The seating's order: only rows of this table's current order are visible.
    const lines = await tx.execute<{
      id: string;
      name: string;
      quantity: string;
      unit_price_minor: string;
      note: string | null;
      addons: string[];
      ticket_status: "new" | "cooking" | "ready" | "completed" | null;
      line_done: boolean | null;
    }>(sql`
      select l.id, l.name, l.quantity::text as quantity, l.unit_price_minor::text as unit_price_minor, l.note,
             coalesce((select array_agg(a.name order by a.id) from order_line_addons a where a.line_id = l.id), '{}') as addons,
             k.ticket_status, k.line_done
      from order_lines l
      left join lateral (
        select kt.status as ticket_status, ktl.status = 'done' as line_done
        from kitchen_ticket_lines ktl join kitchen_tickets kt on kt.id = ktl.ticket_id
        where ktl.order_line_id = l.id and ktl.status <> 'voided' and kt.kind in ('new', 'addon')
        order by ktl.created_at desc limit 1) k on true
      where l.order_id = ${t.orderId} and l.status = 'sent' and l.parent_line_id is null
      order by l.sort`);
    const requests = await tx.execute<{
      id: string;
      status: "pending" | "queued" | "sent" | "rejected";
      created_at: string;
      reject_reason: string | null;
    }>(sql`
      select id, status, created_at::text as created_at, reject_reason from qr_orders
      where order_id = ${t.orderId} or order_id is null
      order by created_at desc limit 20`);
    const calls = await tx.execute<{ kind: TableCallKind; created_at: string }>(sql`
      select kind, created_at::text as created_at from table_calls
      where (order_id = ${t.orderId} or order_id is null) and done_at is null`);

    let total = 0n;
    const guestLines = lines.map((l) => {
      const amount = guestLineAmount(BigInt(l.unit_price_minor), l.quantity);
      total += amount;
      return {
        id: l.id,
        name: l.name,
        quantity: l.quantity.replace(/\.?0+$/, ""),
        amountMinor: amount.toString(),
        addons: l.addons,
        note: l.note,
        kitchen: guestKitchenStatus(l.ticket_status, l.line_done === true),
      };
    });

    return {
      outlet: { name: outlet?.name ?? "" },
      table: { name: t.tableName },
      closed,
      categories: categories.filter((c) => items.some((i) => i.category_id === c.id)),
      items: items.map((i) => ({
        id: i.id,
        categoryId: i.category_id,
        name: i.name,
        description: i.description,
        priceMinor: i.price_minor,
        soldOut: i.sold_out,
        addonGroupIds: i.addon_group_ids,
      })),
      addonGroups: rules
        .filter((g) => usedGroups.has(g.id))
        .map((g): GuestAddonGroup => ({
          id: g.id,
          name: g.name,
          required: g.required,
          minChoices: g.minChoices,
          maxChoices: g.maxChoices,
          options: g.options
            .filter((o) => o.active)
            .map((o) => ({ id: o.id, name: o.name, priceMinor: o.priceMinor.toString() })),
        })),
      lines: guestLines,
      itemsTotalMinor: total.toString(),
      requests: requests.map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
        rejectReason: r.reject_reason,
      })),
      calls: calls.map((c) => ({ kind: c.kind, since: new Date(c.created_at).toISOString() })),
    };
  });
}

const closedMessage = (r: Exclude<GuestClosedReason, null>) =>
  r === "qr_off"
    ? "Ordering from your phone is off at the moment. Please ask a waiter."
    : "This table's bill is closed. Please ask a waiter.";

/** FR-QR-03, -04, -10: checks the order against the menu and the limits and records it. */
export async function placeGuestOrder(
  token: string,
  input: GuestOrderInput & { lines: { addonOptionIds: string[] }[] },
): Promise<{ status: "pending" | "queued" }> {
  return withTable(token, async (tx, t) => {
    const closed = await closedReason(tx, t);
    if (closed) throw new GuestError(409, "closed", closedMessage(closed));

    const [again] = await tx.execute<{ status: "pending" | "queued" | "sent" | "rejected" }>(
      sql`select status from qr_orders where id = ${input.id}`,
    );
    if (again) return { status: again.status === "pending" ? "pending" : "queued" };

    const [recent] = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from qr_orders
      where created_at > now() - make_interval(mins => ${QR_LIMITS.windowMinutes})`);
    if ((recent?.n ?? 0) >= QR_LIMITS.ordersPerWindow)
      throw new GuestError(
        429,
        "rate_limited",
        "That's a lot of orders in a short time. Please ask a waiter.",
      );
    const lineIds = new Set(input.lines.map((l) => l.id));
    if (lineIds.size !== input.lines.length || lineIds.has(input.id))
      throw badRequest("Each line needs its own id");

    const items = new Map(
      (await loadItems(tx, t.outletId, await priceList(tx, t))).map((i) => [i.id, i]),
    );
    const rules = await loadAddonRules(tx, t.outletId);
    let preview = 0n;
    for (const l of input.lines) {
      const item = items.get(l.itemId);
      if (!item) throw badRequest("An item is no longer on the menu. Reload the page.");
      if (item.sold_out) throw new GuestError(409, "sold_out", `${item.name} is sold out`);
      const groups = item.addon_group_ids.flatMap((id) => rules.filter((g) => g.id === id));
      const addons = validateAddons(groups, l.addonOptionIds);
      if (!addons.ok) throw badRequest(`${item.name}: check the choices`);
      preview += guestLineAmount(
        unitPrice(BigInt(item.price_minor), addons.value.extraMinor),
        String(l.quantity),
      );
    }

    const [approved] = await tx.execute<{ yes: boolean }>(sql`
      select exists (select 1 from qr_orders where status = 'sent') as yes`);
    const qr = await setting<{ approveEveryRound?: boolean }>(tx, t.outletId, "qr");
    const status = qrOrderStatus({
      approveEveryRound: qr?.approveEveryRound !== false,
      approvedBefore: approved?.yes === true,
    });
    await tx.execute(sql`
      insert into qr_orders (id, tenant_id, outlet_id, table_id, order_id, status, lines, preview_minor, guest_note)
      values (${input.id}, ${t.tenantId}, ${t.outletId}, ${t.tableId}, ${t.orderId}, ${status},
              ${JSON.stringify(input.lines)}::jsonb, ${preview}, ${input.note || null})`);
    return { status };
  });
}

/** FR-QR-07: Call waiter / Ask for the bill. Pressing again while one is open changes nothing. */
export async function callStaff(token: string, kind: TableCallKind): Promise<void> {
  await withTable(token, async (tx, t) => {
    const closed = await closedReason(tx, t);
    if (closed) throw new GuestError(409, "closed", closedMessage(closed));
    if (kind === "bill" && !t.orderId)
      throw new GuestError(409, "closed", "There is nothing on your bill yet.");
    await tx.execute(sql`
      insert into table_calls (tenant_id, outlet_id, table_id, order_id, kind)
      values (${t.tenantId}, ${t.outletId}, ${t.tableId}, ${t.orderId}, ${kind})
      on conflict (table_id, kind) where done_at is null do nothing`);
  });
}
