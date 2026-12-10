import { newId } from "@pos/core/id";
import type { OrderView, PosMenu } from "@pos/contracts/pos";
import type { PosQrList } from "@pos/contracts/qr";
import { createDb, type DbHandle } from "@pos/db";
import { SEED_OUTLET_ID, SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as menuRoute } from "@/app/api/pos/menu/route";
import { POST as createRoute } from "@/app/api/orders/route";
import { POST as voidRoute } from "@/app/api/orders/[id]/void/route";
import { GET as qrRoute } from "@/app/api/pos/qr/route";
import { POST as approveRoute } from "@/app/api/pos/qr/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/pos/qr/[id]/reject/route";
import { POST as callDoneRoute } from "@/app/api/pos/qr/calls/[id]/done/route";
import { freshLimits, TestClient } from "../../../../test/client";
import { inTenant } from "../tenant";

/**
 * QR orders on the staff side (docs/plans/P2-QR.md §2, §5, §6; FR-QR-04, -07, D2).
 * The guest's insert is made as pos_guest, exactly as apps/guest does it.
 */
const enabled = !!process.env.TEST_DATABASE_URL;

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

describe.skipIf(!enabled)("QR orders on the POS (integration)", () => {
  let waiter: TestClient;
  let kitchen: TestClient;
  let manager: TestClient;
  let menu: PosMenu;
  let guestDb: DbHandle;
  let waiterId: string;

  const item = (code: string) => {
    const i = menu.items.find((x) => x.code === code);
    if (!i) throw new Error(`no item ${code}`);
    return i;
  };

  /** Seats a free table with one line, as a waiter would. */
  async function seat(): Promise<OrderView & { tableId: string }> {
    const [t] = await q<{ id: string }>(sql`
      select id from dining_tables where outlet_id = ${SEED_OUTLET_ID} and status = 'free'
        and archived_at is null order by name desc limit 1`);
    const r = await waiter.call(createRoute, "/api/orders", {
      body: {
        clientId: newId(),
        type: "dine_in",
        tableId: t!.id,
        guests: 2,
        lines: [{ id: newId(), itemId: item("MN01").id, quantity: "1" }],
      },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return { ...(r.json as OrderView), tableId: t!.id };
  }

  /** What apps/guest does: a request row, as pos_guest, scoped to the table's seating. */
  async function guestOrder(
    /** `id: ""` is a free table: the guest ordered before anyone opened it. */
    o: { id: string; tableId: string },
    status: "pending" | "queued",
    lines: { itemId: string; quantity: number }[],
  ): Promise<string> {
    const id = newId();
    await guestDb.sql.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true),
                      set_config('app.guest_table_id', ${o.tableId}, true),
                      set_config('app.guest_order_id', ${o.id}, true)`;
      const json = JSON.stringify(lines.map((l) => ({ id: newId(), addonOptionIds: [], ...l })));
      await tx`insert into qr_orders (id, tenant_id, outlet_id, table_id, order_id, status, lines, preview_minor)
               values (${id}, ${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${o.tableId}, ${o.id || null}, ${status},
                       ${json}::jsonb, 0)`;
    });
    return id;
  }

  async function guestCall(o: { id: string; tableId: string }, kind: "waiter" | "bill") {
    await guestDb.sql.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true),
                      set_config('app.guest_table_id', ${o.tableId}, true),
                      set_config('app.guest_order_id', ${o.id}, true)`;
      await tx`insert into table_calls (tenant_id, outlet_id, table_id, order_id, kind)
               values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${o.tableId}, ${o.id}, ${kind})`;
    });
  }

  const list = async (c: TestClient) => {
    const r = await c.call(qrRoute, "/api/pos/qr");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json as PosQrList;
  };
  const qrRow = async (id: string) =>
    (
      await q<{ status: string; round_id: string | null; reject_reason: string | null }>(
        sql`select status, round_id, reject_reason from qr_orders where id = ${id}`,
      )
    )[0]!;

  beforeAll(async () => {
    freshLimits();
    waiter = new TestClient();
    await waiter.enrol();
    expect((await waiter.login("4444")).status).toBe(200);
    kitchen = new TestClient();
    await kitchen.enrol();
    await kitchen.setKind("kds");
    expect((await kitchen.login("5555")).status).toBe(200);
    manager = new TestClient();
    await manager.enrol();
    expect((await manager.login("2222")).status).toBe(200);
    menu = (await waiter.call(menuRoute, "/api/pos/menu")).json as PosMenu;
    guestDb = createDb(process.env.GUEST_DATABASE_URL!, { max: 1 });
    waiterId = (await q<{ id: string }>(sql`select id from users where name = 'Nimal Silva'`))[0]!
      .id;
  });
  afterAll(() => guestDb.close());
  beforeEach(() => freshLimits());

  it("accepting an order from a free table opens the table and sends it (owner 2026-12-11)", async () => {
    const [t] = await q<{ id: string; name: string }>(sql`
      select id, name from dining_tables where outlet_id = ${SEED_OUTLET_ID} and status = 'free'
        and archived_at is null order by name limit 1`);
    const unseated = { id: "", tableId: t!.id };
    const nobody = await guestOrder(unseated, "pending", [
      { itemId: item("MN01").id, quantity: 1 },
    ]);
    const id = await guestOrder(unseated, "pending", [{ itemId: item("MN01").id, quantity: 2 }]);
    const waiting = (await list(waiter)).orders.filter((x) => x.tableId === t!.id);
    expect(waiting.map((x) => x.orderId)).toEqual([null, null]);

    // Nobody sits there: turning it down leaves the table free.
    const no = await waiter.call(rejectRoute, "", {
      params: { id: nobody },
      body: { reason: "Nobody at this table" },
    });
    expect(no.status, JSON.stringify(no.json)).toBe(200);
    expect((await qrRow(nobody)).status).toBe("rejected");

    const r = await waiter.call(approveRoute, "", { params: { id }, body: {} });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const [table] = await q<{ status: string; current_order_id: string | null }>(
      sql`select status, current_order_id from dining_tables where id = ${t!.id}`,
    );
    expect(table!.status).toBe("occupied");
    const [o] = await q<{ type: string; waiter_id: string; lines: number; tickets: number }>(sql`
      select o.type, o.waiter_id,
             (select count(*)::int from order_lines l where l.order_id = o.id) as lines,
             (select count(*)::int from kitchen_tickets k join order_rounds r on r.id = k.round_id
              where r.order_id = o.id) as tickets
      from orders o where o.id = ${table!.current_order_id}`);
    expect(o).toEqual({ type: "dine_in", waiter_id: waiterId, lines: 1, tickets: 1 });
    const [sent] = await q<{ status: string; order_id: string }>(
      sql`select status, order_id from qr_orders where id = ${id}`,
    );
    expect(sent).toEqual({ status: "sent", order_id: table!.current_order_id });
  });

  it("a waiter approves the first QR order: it becomes a round with kitchen cards (D2)", async () => {
    const o = await seat();
    const id = await guestOrder(o, "pending", [{ itemId: item("MN01").id, quantity: 2 }]);

    const l = await list(waiter);
    const mine = l.orders.find((x) => x.id === id);
    expect(mine).toMatchObject({ orderId: o.id, tableId: o.tableId, status: "pending" });
    expect(mine!.lines).toEqual([{ name: item("MN01").name, quantity: 2, addons: [], note: null }]);

    const r = await waiter.call(approveRoute, "", { params: { id }, body: {} });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const row = await qrRow(id);
    expect(row.status).toBe("sent");
    const [round] = await q<{
      number: number;
      source: string;
      sent_by: string;
      tickets: number;
    }>(sql`
      select r.number, r.source, r.sent_by,
             (select count(*)::int from kitchen_tickets k where k.round_id = r.id) as tickets
      from order_rounds r where r.id = ${row.round_id}`);
    expect(round).toEqual({ number: 2, source: "qr", sent_by: waiterId, tickets: 1 });
    const [line] = await q<{ quantity: string; unit_price_minor: string }>(sql`
      select quantity::text, unit_price_minor::text from order_lines where round_id = ${row.round_id}`);
    expect(Number(line!.quantity)).toBe(2);
    expect(line!.unit_price_minor).toBe(item("MN01").prices.dine_in);
    const [audit] = await q<{ n: number }>(sql`
      select count(*)::int as n from audit_log where action = 'qr.approved' and entity_id = ${o.id}`);
    expect(audit!.n).toBe(1);

    // A double tap changes nothing.
    expect((await waiter.call(approveRoute, "", { params: { id }, body: {} })).status).toBe(200);
    const [rounds] = await q<{ n: number }>(
      sql`select count(*)::int as n from order_rounds where order_id = ${o.id}`,
    );
    expect(rounds!.n).toBe(2);
  });

  it("later rounds go straight through, credited to the waiter who approved the seating", async () => {
    const o = await seat();
    const first = await guestOrder(o, "pending", [{ itemId: item("MN01").id, quantity: 1 }]);
    expect((await waiter.call(approveRoute, "", { params: { id: first }, body: {} })).status).toBe(
      200,
    );
    const next = await guestOrder(o, "queued", [{ itemId: item("MN01").id, quantity: 1 }]);
    // The kitchen screen's poll sends it.
    const l = await list(kitchen);
    expect(l.orders.some((x) => x.id === next)).toBe(false);
    const row = await qrRow(next);
    expect(row.status).toBe("sent");
    const [round] = await q<{ sent_by: string; source: string }>(
      sql`select sent_by, source from order_rounds where id = ${row.round_id}`,
    );
    expect(round).toEqual({ sent_by: waiterId, source: "qr" });
  });

  it("a queued order with a sold-out item is turned down with the reason", async () => {
    const o = await seat();
    const first = await guestOrder(o, "pending", [{ itemId: item("MN01").id, quantity: 1 }]);
    await waiter.call(approveRoute, "", { params: { id: first }, body: {} });
    await q(sql`
      insert into item_availability (tenant_id, outlet_id, item_id, sold_out)
      values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${item("MN02").id}, true)
      on conflict (item_id) do update set sold_out = true`);
    try {
      const next = await guestOrder(o, "queued", [{ itemId: item("MN02").id, quantity: 1 }]);
      await list(waiter);
      const row = await qrRow(next);
      expect(row.status).toBe("rejected");
      expect(row.reject_reason).toMatch(/sold out/);
    } finally {
      await q(
        sql`update item_availability set sold_out = false where item_id = ${item("MN02").id}`,
      );
    }
  });

  it("a waiter can turn an order down; a closed table's requests and calls close too", async () => {
    const o = await seat();
    const a = await guestOrder(o, "pending", [{ itemId: item("MN01").id, quantity: 1 }]);
    const r = await waiter.call(rejectRoute, "", {
      params: { id: a },
      body: { reason: "Kitchen closing" },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(await qrRow(a)).toMatchObject({ status: "rejected", reject_reason: "Kitchen closing" });
    const again = await waiter.call(approveRoute, "", { params: { id: a }, body: {} });
    expect(again.status).toBe(409);

    const b = await guestOrder(o, "pending", [{ itemId: item("MN01").id, quantity: 1 }]);
    await guestCall(o, "bill");
    const v = await manager.callApproved(
      voidRoute,
      "",
      { params: { id: o.id }, body: { version: o.version, reason: "Other", made: false } },
      {
        permission: "order.void_order",
        subjectType: "order",
        subjectId: o.id,
        payload: { orderId: o.id, reason: "Other", made: false },
      },
      "2222",
    );
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const l = await list(waiter);
    expect(l.orders.some((x) => x.id === b)).toBe(false);
    expect(l.calls.some((c) => c.tableId === o.tableId)).toBe(false);
    expect(await qrRow(b)).toMatchObject({ status: "rejected" });
  });

  it("Call waiter / Ask for the bill show until someone marks them done (FR-QR-07)", async () => {
    const o = await seat();
    await guestCall(o, "waiter");
    let l = await list(waiter);
    const call = l.calls.find((c) => c.tableId === o.tableId);
    expect(call).toMatchObject({ kind: "waiter" });
    const r = await waiter.call(callDoneRoute, "", { params: { id: call!.id }, body: {} });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    l = await list(waiter);
    expect(l.calls.some((c) => c.id === call!.id)).toBe(false);
    expect(
      (await waiter.call(callDoneRoute, "", { params: { id: newId() }, body: {} })).status,
    ).toBe(404);
  });

  it("the kitchen can't approve or reject QR orders", async () => {
    const o = await seat();
    const id = await guestOrder(o, "pending", [{ itemId: item("MN01").id, quantity: 1 }]);
    expect((await kitchen.call(approveRoute, "", { params: { id }, body: {} })).status).toBe(403);
    expect(
      (await kitchen.call(rejectRoute, "", { params: { id }, body: { reason: "x" } })).status,
    ).toBe(403);
  });
});
