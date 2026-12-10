import { createDb, type DbHandle } from "@pos/db";
import { SEED_OUTLET_ID, SEED_TENANT_ID } from "@pos/db/seed-data";
import { newId } from "@pos/core/id";
import { signTableToken } from "@pos/security/qr";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { callStaff, loadGuestView, placeGuestOrder } from "./guest";
import { GuestError, resetRateLimits } from "./http";

/**
 * QR ordering from the guest's side, as pos_guest (docs/plans/P2-QR.md §6):
 * the table must be open and QR on, tokens are checked, prices come from the
 * menu, limits hold, and the role can't reach anything but its own table.
 */
const enabled = !!process.env.GUEST_DATABASE_URL;
const SECRET = "ab".repeat(32);

describe.skipIf(!enabled)("guest QR ordering (integration)", () => {
  let owner: DbHandle;
  let tableA: { id: string; name: string };
  let tableB: { id: string; name: string };
  let tableC: { id: string; name: string };
  let plain: { id: string; price: string };
  let withAddon: { id: string; groupId: string; optionIds: string[] };
  let waiterId: string;

  const asOwner = <T>(
    fn: (tx: Parameters<Parameters<DbHandle["db"]["transaction"]>[0]>[0]) => Promise<T>,
  ) =>
    owner.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`);
      return fn(tx);
    });
  const token = (tableId: string, v = 1) => signTableToken(SECRET, tableId, v);

  async function setQr(on: boolean, approveEveryRound = false) {
    await asOwner(async (tx) => {
      const [f] = await tx.execute<{ value: Record<string, boolean> }>(sql`
        select value from settings where outlet_id = ${SEED_OUTLET_ID} and key = 'features'
        order by effective_from desc limit 1`);
      await tx.execute(sql`
        insert into settings (tenant_id, outlet_id, key, value, effective_from)
        values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'features',
                ${JSON.stringify({ ...f!.value, qrOrdering: on })}::jsonb, clock_timestamp() - interval '1 second'),
               (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, 'qr',
                ${JSON.stringify({ approveEveryRound })}::jsonb, clock_timestamp() - interval '1 second')`);
    });
  }

  /** Seats a table like the POS does: an open dine-in order on it. */
  async function openTable(tableId: string): Promise<string> {
    return asOwner(async (tx) => {
      let [day] = await tx.execute<{ id: string }>(
        sql`select id from business_days where outlet_id = ${SEED_OUTLET_ID} and status = 'open'`,
      );
      day ??= (
        await tx.execute<{ id: string }>(sql`
          insert into business_days (tenant_id, outlet_id, business_date)
          values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, current_date) returning id`)
      )[0]!;
      const [o] = await tx.execute<{ id: string }>(sql`
        insert into orders (tenant_id, outlet_id, business_day_id, number, type, table_id, waiter_id)
        values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${day.id},
                (select coalesce(max(number), 5000) + 1 from orders), 'dine_in', ${tableId}, ${waiterId})
        returning id`);
      await tx.execute(sql`
        update dining_tables set status = 'occupied', current_order_id = ${o!.id} where id = ${tableId}`);
      return o!.id;
    });
  }

  async function closeTable(tableId: string) {
    await asOwner(async (tx) => {
      const [t] = await tx.execute<{ order_id: string }>(
        sql`select current_order_id as order_id from dining_tables where id = ${tableId}`,
      );
      await tx.execute(
        sql`update dining_tables set status = 'free', current_order_id = null where id = ${tableId}`,
      );
      if (t?.order_id)
        await tx.execute(sql`update orders set status = 'paid' where id = ${t.order_id}`);
    });
  }

  const order = (lines: { itemId: string; quantity?: number; addonOptionIds?: string[] }[]) => ({
    id: newId(),
    lines: lines.map((l) => ({
      id: newId(),
      itemId: l.itemId,
      quantity: l.quantity ?? 1,
      addonOptionIds: l.addonOptionIds ?? [],
    })),
  });

  const refused = async (p: Promise<unknown>, status: number) => {
    const e = await p.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GuestError);
    expect((e as GuestError).status).toBe(status);
    return e as GuestError;
  };

  beforeAll(async () => {
    owner = createDb(process.env.TEST_OWNER_URL!, { max: 2 });
    await asOwner(async (tx) => {
      const tables = await tx.execute<{ id: string; name: string }>(sql`
        select id, name from dining_tables where outlet_id = ${SEED_OUTLET_ID} and status = 'free'
        order by name limit 3`);
      [tableA, tableB, tableC] = [tables[0]!, tables[1]!, tables[2]!];
      const [p] = await tx.execute<{ id: string; price: string }>(sql`
        select i.id, i.price_minor::text as price from menu_items i
        where i.active and not i.is_combo and i.available_qr and i.available_dine_in
          and not exists (select 1 from menu_item_addon_groups m where m.item_id = i.id)
        order by i.name limit 1`);
      plain = p!;
      const [a] = await tx.execute<{ id: string; group_id: string; option_ids: string[] }>(sql`
        select m.item_id as id, g.id as group_id,
               array(select o.id from addon_options o where o.group_id = g.id and o.active order by o.sort) as option_ids
        from menu_item_addon_groups m join addon_groups g on g.id = m.group_id
        join menu_items i on i.id = m.item_id and not i.is_combo and i.active
        order by g.max_choices limit 1`);
      withAddon = { id: a!.id, groupId: a!.group_id, optionIds: a!.option_ids };
      const [w] = await tx.execute<{ id: string }>(
        sql`select u.id from users u join roles r on r.id = u.role_id where r.code = 'waiter' limit 1`,
      );
      waiterId = w!.id;
    });
  });
  afterAll(async () => {
    await closeTable(tableA.id);
    await closeTable(tableB.id);
    await asOwner((tx) =>
      tx.execute(sql`update table_calls set done_at = now() where table_id = ${tableC.id}`),
    );
    await owner.close();
  });
  beforeEach(() => resetRateLimits());

  it("refuses a forged, unknown or rotated QR code", async () => {
    await refused(loadGuestView("not-a-token"), 404);
    await refused(loadGuestView(signTableToken("cd".repeat(32), tableA.id, 1)), 404);
    await refused(loadGuestView(token(newId())), 404);
    await refused(loadGuestView(token(tableA.id, 2)), 404);
    await asOwner((tx) =>
      tx.execute(sql`update dining_tables set qr_token_version = 2 where id = ${tableA.id}`),
    );
    await refused(loadGuestView(token(tableA.id, 1)), 404);
    const v = await loadGuestView(token(tableA.id, 2));
    expect(v.table.name).toBe(tableA.name);
    await asOwner((tx) =>
      tx.execute(sql`update dining_tables set qr_token_version = 1 where id = ${tableA.id}`),
    );
  });

  it("shows the menu any time but takes orders only when QR is on", async () => {
    await setQr(false);
    const v = await loadGuestView(token(tableA.id));
    expect(v.closed).toBe("qr_off");
    expect(v.items.length).toBeGreaterThan(0);
    expect(v.items.find((i) => i.id === plain.id)?.priceMinor).toBe(plain.price);
    await refused(placeGuestOrder(token(tableA.id), order([{ itemId: plain.id }])), 409);
    await refused(callStaff(token(tableA.id), "waiter"), 409);
  });

  it("takes an order and a waiter call from a free table; the bill needs an order (owner 2026-12-11)", async () => {
    await setQr(true);
    let v = await loadGuestView(token(tableC.id));
    expect(v.closed).toBeNull();
    expect(v.lines).toEqual([]);
    const o = order([{ itemId: plain.id }]);
    expect(await placeGuestOrder(token(tableC.id), o)).toEqual({ status: "pending" });
    const [row] = await asOwner((tx) =>
      tx.execute<{ order_id: string | null; status: string }>(
        sql`select order_id, status from qr_orders where id = ${o.id}`,
      ),
    );
    expect(row).toEqual({ order_id: null, status: "pending" });
    await callStaff(token(tableC.id), "waiter");
    await refused(callStaff(token(tableC.id), "bill"), 409);
    v = await loadGuestView(token(tableC.id));
    expect(v.requests.map((r) => r.status)).toEqual(["pending"]);
    expect(v.calls.map((c) => c.kind)).toEqual(["waiter"]);
    // Another table sees none of it.
    expect((await loadGuestView(token(tableA.id))).requests).toEqual([]);
  });

  it("takes an order for a seated table; the first waits for the waiter, a resend is a no-op", async () => {
    await setQr(true);
    const orderId = await openTable(tableA.id);
    expect((await loadGuestView(token(tableA.id))).closed).toBeNull();

    const o = order([{ itemId: plain.id, quantity: 2 }]);
    expect(await placeGuestOrder(token(tableA.id), o)).toEqual({ status: "pending" });
    expect(await placeGuestOrder(token(tableA.id), o)).toEqual({ status: "pending" });
    const rows = await asOwner((tx) =>
      tx.execute<{ status: string; preview_minor: string; order_id: string }>(sql`
        select status, preview_minor::text as preview_minor, order_id from qr_orders where id = ${o.id}`),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      status: "pending",
      preview_minor: (BigInt(plain.price) * 2n).toString(),
      order_id: orderId,
    });
    const v = await loadGuestView(token(tableA.id));
    expect(v.requests.map((r) => r.status)).toEqual(["pending"]);
  });

  it("sends later rounds straight through once a waiter approved the seating (D2)", async () => {
    await setQr(true);
    const seating = await asOwner(async (tx) => {
      const [t] = await tx.execute<{ order_id: string }>(
        sql`select current_order_id as order_id from dining_tables where id = ${tableA.id}`,
      );
      const [r] = await tx.execute<{ id: string }>(sql`
        insert into order_rounds (tenant_id, order_id, number, sent_by, source)
        values (${SEED_TENANT_ID}, ${t!.order_id}, 1, ${waiterId}, 'qr') returning id`);
      await tx.execute(sql`
        update qr_orders set status = 'sent', round_id = ${r!.id}, decided_by = ${waiterId}, decided_at = now()
        where order_id = ${t!.order_id} and status = 'pending'`);
      return t!.order_id;
    });
    expect(seating).toBeTruthy();
    expect(await placeGuestOrder(token(tableA.id), order([{ itemId: plain.id }]))).toEqual({
      status: "queued",
    });
    await setQr(true, true);
    expect(await placeGuestOrder(token(tableA.id), order([{ itemId: plain.id }]))).toEqual({
      status: "pending",
    });
  });

  it("checks items, add-ons and sold-out against the menu", async () => {
    await refused(placeGuestOrder(token(tableA.id), order([{ itemId: newId() }])), 400);
    await refused(
      placeGuestOrder(
        token(tableA.id),
        order([{ itemId: withAddon.id, addonOptionIds: [newId()] }]),
      ),
      400,
    );
    await asOwner((tx) =>
      tx.execute(sql`
        insert into item_availability (tenant_id, outlet_id, item_id, sold_out)
        values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${plain.id}, true)
        on conflict (item_id) do update set sold_out = true`),
    );
    const e = await refused(placeGuestOrder(token(tableA.id), order([{ itemId: plain.id }])), 409);
    expect(e.message).toMatch(/sold out/);
    await asOwner((tx) =>
      tx.execute(sql`update item_availability set sold_out = false where item_id = ${plain.id}`),
    );
  });

  it("limits a table to 5 orders in 10 minutes (FR-QR-10)", async () => {
    await closeTable(tableA.id);
    await openTable(tableA.id);
    for (let i = 0; i < 5; i++)
      await placeGuestOrder(token(tableA.id), order([{ itemId: plain.id }]));
    await refused(placeGuestOrder(token(tableA.id), order([{ itemId: plain.id }])), 429);
  });

  it("keeps one open call of each kind per table (FR-QR-07)", async () => {
    await callStaff(token(tableA.id), "waiter");
    await callStaff(token(tableA.id), "waiter");
    await callStaff(token(tableA.id), "bill");
    const v = await loadGuestView(token(tableA.id));
    expect(v.calls.map((c) => c.kind).sort()).toEqual(["bill", "waiter"]);
  });

  it("pos_guest reaches only its own table: no staff, session, audit, bill or settings data", async () => {
    const otherOrder = await openTable(tableB.id);
    const guestDb = createDb(process.env.GUEST_DATABASE_URL!, { max: 1 });
    const guest = guestDb.sql;
    try {
      await guest.begin(async (q) => {
        await q`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true),
                       set_config('app.guest_table_id', ${tableA.id}, true),
                       set_config('app.guest_order_id', '', true)`;
        // Another table's order and its lines are invisible.
        expect(await q`select id from orders where id = ${otherOrder}`).toHaveLength(0);
        expect(await q`select id from dining_tables where id = ${tableB.id}`).toHaveLength(0);
        expect(await q`select id from qr_orders`).toHaveLength(0);
      });
      for (const table of [
        "users",
        "sessions",
        "bo_sessions",
        "devices",
        "audit_log",
        "bills",
        "payments",
        "settings",
        "approvals",
        "journal_entries",
      ])
        await expect(
          guest.begin(async (q) => {
            await q`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
            await q.unsafe(`select 1 from ${table} limit 1`);
          }),
        ).rejects.toThrow(/permission denied/);
      // It can't write a QR order for another table, or change one.
      await expect(
        guest.begin(async (q) => {
          await q`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true),
                         set_config('app.guest_table_id', ${tableA.id}, true),
                         set_config('app.guest_order_id', ${otherOrder}, true)`;
          await q`insert into qr_orders (tenant_id, outlet_id, table_id, order_id, status, lines, preview_minor)
                  values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${tableB.id}, ${otherOrder}, 'pending', '[]', 0)`;
        }),
      ).rejects.toThrow(/row-level security/);
      await expect(
        guest.begin(async (q) => {
          await q`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
          await q`update qr_orders set status = 'sent'`;
        }),
      ).rejects.toThrow(/permission denied/);
      await expect(
        guest.begin(async (q) => {
          await q`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
          await q`select password_hash from users`;
        }),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await guestDb.close();
    }
  });
});
