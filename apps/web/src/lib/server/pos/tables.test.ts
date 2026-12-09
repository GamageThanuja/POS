import { newId } from "@pos/core/id";
import type { OrderView, PosArea, PosMenu, PosTable } from "@pos/contracts/pos";
import { SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as menuRoute } from "@/app/api/pos/menu/route";
import { GET as tablesRoute } from "@/app/api/pos/tables/route";
import { POST as createRoute } from "@/app/api/orders/route";
import { GET as getRoute } from "@/app/api/orders/[id]/route";
import { POST as transferRoute } from "@/app/api/orders/[id]/transfer/route";
import { POST as moveRoute } from "@/app/api/orders/[id]/move-lines/route";
import { POST as mergeRoute } from "@/app/api/orders/[id]/merge-tables/route";
import { POST as releaseRoute } from "@/app/api/orders/[id]/release/route";
import { POST as payRoute } from "@/app/api/orders/[id]/pay/route";
import { freshLimits, TestClient, finishKitchen } from "../../../../test/client";
import { inTenant } from "../tenant";

/** POS2 slice C (docs/plans/POS2.md): floor plan and table operations (FR-TBL-05, -07..-10, -12). */
const enabled = !!process.env.TEST_DATABASE_URL;

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

describe.skipIf(!enabled)("POS2 floor plan and table operations (integration)", () => {
  let waiter: TestClient;
  let cashier: TestClient;
  let menu: PosMenu;

  const item = (code: string) => menu.items.find((x) => x.code === code)!;
  const line = (code: string, quantity = "1") => ({ id: newId(), itemId: item(code).id, quantity });
  const floor = async () =>
    ((await waiter.call(tablesRoute, "")).json.areas as PosArea[]).flatMap((a) => a.tables);
  const table = async (id: string) => (await floor()).find((t) => t.id === id)!;
  const get = async (id: string) =>
    (await waiter.call(getRoute, "", { params: { id } })).json as OrderView;
  /** Free tables, each used once per run so the tests don't share any. */
  let free: PosTable[] = [];
  const freeTable = () => free.shift()!;
  const seat = async (codes: string[], guests = 2) => {
    const t = freeTable();
    const r = await waiter.call(createRoute, "", {
      body: {
        clientId: newId(),
        type: "dine_in",
        tableId: t.id,
        guests,
        lines: codes.map((c) => line(c)),
      },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return { table: t, order: r.json as OrderView };
  };
  const post = (route: typeof transferRoute, o: OrderView, body: object) =>
    waiter.call(route, "", { params: { id: o.id }, body: { version: o.version, ...body } });

  beforeAll(async () => {
    freshLimits();
    waiter = new TestClient();
    await waiter.enrol();
    expect((await waiter.login("4444")).status).toBe(200);
    cashier = new TestClient();
    await cashier.enrol();
    expect((await cashier.login("3333")).status).toBe(200);
    menu = (await waiter.call(menuRoute, "/api/pos/menu")).json as PosMenu;
    free = (await floor()).filter((t) => t.status === "free");
    expect(free.length).toBeGreaterThanOrEqual(10);
  });
  beforeEach(() => freshLimits());

  it("FR-TBL-01..-05: the floor shows geometry, the running total, guests and the waiter", async () => {
    const { table: t, order } = await seat(["MN01"], 3);
    const shown = await table(t.id);
    expect(shown).toMatchObject({ status: "occupied", currentOrderId: order.id, linkedTo: null });
    expect(shown.w).toBeGreaterThan(0);
    expect(shown.order).toMatchObject({
      number: order.number,
      totalMinor: order.totals.totalMinor,
      guests: 3,
      waiterName: expect.any(String),
    });
  });

  it("FR-TBL-07: transfer to a free table moves the order; the kitchen gets a MOVED ticket", async () => {
    const { table: from, order } = await seat(["MN01"]);
    const to = freeTable();
    const r = await post(transferRoute, order, { tableId: to.id });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const moved = r.json as OrderView;
    expect(moved.id).toBe(order.id);
    expect(moved.table).toEqual({ id: to.id, name: to.name });
    expect((await table(from.id)).status).toBe("free");
    expect((await table(to.id)).currentOrderId).toBe(order.id);
    const tickets = await q<{ kind: string; table_label: string }>(sql`
      select kind, table_label from kitchen_tickets where order_id = ${order.id} order by created_at`);
    expect(tickets.at(-1)).toEqual({ kind: "moved", table_label: `Table ${to.name}` });
    // The old version is stale now (rule 15).
    expect((await post(transferRoute, order, { tableId: from.id })).status).toBe(409);
  });

  it("FR-TBL-07: transfer onto an occupied table merges the orders and adds the guests", async () => {
    const a = await seat(["MN01"], 2);
    const b = await seat(["MN02"], 3);
    const r = await post(transferRoute, a.order, { tableId: b.table.id });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const into = r.json as OrderView;
    expect(into.id).toBe(b.order.id);
    expect(into.guests).toBe(5);
    expect(into.lines.map((l) => l.name).sort()).toEqual(
      [...a.order.lines, ...b.order.lines].map((l) => l.name).sort(),
    );
    // One bill now: taxes and the Rs. 1 rounding are worked out once (rule 11), so compare subtotals.
    expect(BigInt(into.totals.subtotalMinor)).toBe(
      BigInt(a.order.totals.subtotalMinor) + BigInt(b.order.totals.subtotalMinor),
    );
    const [old] = await q<{ status: string; merged_into_order_id: string }>(sql`
      select status, merged_into_order_id from orders where id = ${a.order.id}`);
    expect(old).toEqual({ status: "merged", merged_into_order_id: b.order.id });
    expect((await table(a.table.id)).status).toBe("free");
  });

  it("FR-TBL-08: move items to a free table opens a new order there; moving the rest closes the old one", async () => {
    const { table: from, order } = await seat(["MN01", "MN02"]);
    const to = freeTable();
    const first = order.lines[0]!;
    const r = await post(moveRoute, order, { lineIds: [first.id], tableId: to.id });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const left = r.json as OrderView;
    expect(left.lines.map((l) => l.id)).toEqual([order.lines[1]!.id]);
    const there = await table(to.id);
    expect(there.status).toBe("occupied");
    const newOrder = await get(there.currentOrderId!);
    expect(newOrder.lines.map((l) => l.id)).toEqual([first.id]);
    expect(newOrder.table?.id).toBe(to.id);

    // The last line goes too: the old order closes as merged and its table frees.
    const r2 = await post(moveRoute, left, { lineIds: [order.lines[1]!.id], tableId: to.id });
    expect(r2.status, JSON.stringify(r2.json)).toBe(200);
    expect((r2.json as OrderView).status).toBe("merged");
    expect((await table(from.id)).status).toBe("free");
    expect((await get(newOrder.id)).lines).toHaveLength(2);
  });

  it("FR-TBL-09: merge tables links a free table and absorbs an occupied one; paying frees all", async () => {
    const a = await seat(["MN01"], 2);
    const b = await seat(["MN02"], 4);
    const extra = freeTable();
    const r = await post(mergeRoute, a.order, { tableIds: [b.table.id, extra.id] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const merged = r.json as OrderView;
    expect(merged.lines).toHaveLength(2);
    expect(merged.guests).toBe(6);
    expect(merged.linkedTables.map((t) => t.id).sort()).toEqual([b.table.id, extra.id].sort());
    expect((await table(b.table.id)).linkedTo).toBe(a.table.name);
    expect((await table(extra.id)).currentOrderId).toBe(a.order.id);

    const cash = menu.paymentMethods.find((m) => m.code === "CASH")!.id;
    await finishKitchen(SEED_TENANT_ID, merged.id);
    const paid = await cashier.call(payRoute, "", {
      params: { id: merged.id },
      body: {
        version: merged.version,
        clientId: newId(),
        tenders: [{ methodId: cash, amountMinor: merged.totals.totalMinor }],
      },
    });
    expect(paid.status, JSON.stringify(paid.json)).toBe(201);
    for (const id of [a.table.id, b.table.id, extra.id])
      expect((await table(id)).status).toBe("free");
    const [links] = await q<{ n: number }>(sql`
      select count(*)::int as n from table_links where order_id = ${a.order.id} and unlinked_at is null`);
    expect(links!.n).toBe(0);
  });

  it("FR-TBL-10: release frees an empty table only", async () => {
    const { table: t, order } = await seat(["MN01"]);
    expect((await post(releaseRoute, order, {})).status).toBe(409);
    expect((await table(t.id)).status).toBe("occupied");
  });

  it("a takeaway order can't be moved to a table", async () => {
    const o = (
      await cashier.call(createRoute, "", {
        body: { clientId: newId(), type: "takeaway", customerName: "T", lines: [line("MN01")] },
      })
    ).json as OrderView;
    const r = await cashier.call(transferRoute, "", {
      params: { id: o.id },
      body: { version: o.version, tableId: freeTable().id },
    });
    expect(r.status).toBe(400);
  });
});
