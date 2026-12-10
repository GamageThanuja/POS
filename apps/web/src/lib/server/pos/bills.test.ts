import { newId } from "@pos/core/id";
import type { OrderView, PosArea, PosMenu } from "@pos/contracts/pos";
import { SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as menuRoute } from "@/app/api/pos/menu/route";
import { GET as tablesRoute } from "@/app/api/pos/tables/route";
import { POST as createRoute } from "@/app/api/orders/route";
import { GET as getRoute } from "@/app/api/orders/[id]/route";
import { POST as linesRoute } from "@/app/api/orders/[id]/lines/route";
import { POST as prebillRoute } from "@/app/api/orders/[id]/prebill/route";
import { POST as voidLineRoute } from "@/app/api/orders/[id]/void-line/route";
import { POST as splitRoute } from "@/app/api/orders/[id]/split/route";
import { POST as unsplitRoute } from "@/app/api/orders/[id]/unsplit/route";
import { POST as payRoute } from "@/app/api/orders/[id]/pay/route";
import { GET as billRoute } from "@/app/api/bills/[id]/route";
import { freshLimits, TestClient, finishKitchen } from "../../../../test/client";
import { inTenant } from "../tenant";

/** POS2 slice B (docs/plans/POS2.md): pre-bill and split bills (FR-BIL-01..-03, -13). */
const enabled = !!process.env.TEST_DATABASE_URL;

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

describe.skipIf(!enabled)("POS2 pre-bill and split bills (integration)", () => {
  let cashier: TestClient;
  let waiter: TestClient;
  let menu: PosMenu;

  const item = (code: string) => menu.items.find((x) => x.code === code)!;
  const line = (code: string, quantity = "1") => ({ id: newId(), itemId: item(code).id, quantity });
  const cash = () => menu.paymentMethods.find((m) => m.code === "CASH")!.id;
  const get = async (c: TestClient, id: string) =>
    (await c.call(getRoute, "", { params: { id } })).json as OrderView;
  const pay = async (c: TestClient, o: unknown, amountMinor: string, billId?: string) => {
    const order = o as OrderView;
    await finishKitchen(SEED_TENANT_ID, order.id);
    return c.call(payRoute, "", {
      params: { id: order.id },
      body: {
        version: order.version,
        clientId: newId(),
        ...(billId ? { billId } : {}),
        tenders: [{ methodId: cash(), amountMinor }],
      },
    });
  };
  const takeaway = async (lines: unknown[]) => {
    const r = await cashier.call(createRoute, "/api/orders", {
      body: { clientId: newId(), type: "takeaway", customerName: "S", lines },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json as OrderView;
  };

  beforeAll(async () => {
    freshLimits();
    cashier = new TestClient();
    await cashier.enrol();
    expect((await cashier.login("3333")).status).toBe(200);
    waiter = new TestClient();
    await waiter.enrol();
    expect((await waiter.login("4444")).status).toBe(200);
    menu = (await cashier.call(menuRoute, "/api/pos/menu")).json as PosMenu;
  });
  beforeEach(() => freshLimits());

  it("voiding the last item after a pre-bill closes the order, retires the pre-bill and frees the table", async () => {
    const table = ((await waiter.call(tablesRoute, "")).json.areas as PosArea[])
      .flatMap((a) => a.tables)
      .find((t) => t.status === "free")!;
    const o = (
      await waiter.call(createRoute, "", {
        body: {
          clientId: newId(),
          type: "dine_in",
          tableId: table.id,
          guests: 2,
          lines: [line("MN01")],
        },
      })
    ).json as OrderView;
    expect(
      (await cashier.call(prebillRoute, "", { params: { id: o.id }, body: { version: o.version } }))
        .status,
    ).toBe(201);
    const printed = await get(cashier, o.id);
    const lineId = printed.lines[0]!.id;
    const body = { version: printed.version, lineId, reason: "Customer changed mind", made: false };
    const done = await cashier.callApproved(
      voidLineRoute,
      "",
      { params: { id: o.id }, body },
      {
        permission: "order.void_line",
        subjectType: "order_line",
        subjectId: lineId,
        payload: { orderId: o.id, lineId, reason: body.reason, made: false },
      },
      "2222",
    );
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    const [row] = await q<{ order: string; bill: string; table: string }>(sql`
      select o.status as order, b.status as bill, t.status as table
      from orders o join bills b on b.order_id = o.id join dining_tables t on t.id = ${table.id}
      where o.id = ${o.id}`);
    expect(row).toEqual({ order: "voided", bill: "replaced", table: "free" });
  });

  it("FR-BIL-01: a pre-bill marks the table; adding items reopens it; a waiter's reprint needs a manager", async () => {
    const tables = ((await waiter.call(tablesRoute, "")).json.areas as PosArea[]).flatMap(
      (a) => a.tables,
    );
    const table = tables.find((t) => t.status === "free")!;
    const o = (
      await waiter.call(createRoute, "", {
        body: {
          clientId: newId(),
          type: "dine_in",
          tableId: table.id,
          guests: 2,
          lines: [line("MN01")],
        },
      })
    ).json as OrderView;
    const pb = await waiter.call(prebillRoute, "", {
      params: { id: o.id },
      body: { version: o.version },
    });
    expect(pb.status, JSON.stringify(pb.json)).toBe(201);
    expect(pb.json).toMatchObject({ kind: "pre_bill", number: null, splitPart: null });
    expect(pb.json.totals.totalMinor).toBe(o.totals.totalMinor);
    const after = await get(waiter, o.id);
    expect(after.preBillPrinted).toBe(true);
    const [t] = await q<{ status: string }>(
      sql`select status from dining_tables where id = ${table.id}`,
    );
    expect(t!.status).toBe("bill_printed");

    const reprint = await waiter.call(prebillRoute, "", {
      params: { id: o.id },
      body: { version: after.version },
    });
    expect(reprint.json.error?.code).toBe("approval_required");

    const more = await waiter.call(linesRoute, "", {
      params: { id: o.id },
      body: { version: after.version, lines: [line("DS01")] },
    });
    expect(more.status).toBe(200);
    expect((more.json as OrderView).preBillPrinted).toBe(false);
    const [t2] = await q<{ status: string }>(
      sql`select status from dining_tables where id = ${table.id}`,
    );
    expect(t2!.status).toBe("occupied");

    // Paying replaces the open pre-bill.
    const p = await pay(cashier, more.json, (more.json as OrderView).totals.totalMinor);
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    const pre = await q<{ status: string }>(
      sql`select status from bills where order_id = ${o.id} and kind = 'pre_bill'`,
    );
    expect(pre.map((x) => x.status)).toEqual(["replaced"]);
  });

  it("FR-BIL-02: split by items; parts add up to the order; each part is paid and numbered on its own", async () => {
    const o = await takeaway([line("MN01"), line("DS01", "2")]); // 3,776.00
    const mn = o.lines[0]!;
    const ds = o.lines[1]!;
    const s = await cashier.call(splitRoute, "", {
      params: { id: o.id },
      body: {
        version: o.version,
        mode: "items",
        parts: 2,
        assignments: [
          { lineId: mn.id, part: 0, quantity: "1" },
          { lineId: ds.id, part: 0, quantity: "1" },
          { lineId: ds.id, part: 1, quantity: "1" },
        ],
      },
    });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    const split = s.json as OrderView;
    // Part 1: 1,900 + 650 = 2,550 + VAT 459 = 3,009; part 2: 650 + 117 = 767.
    expect(split.splits.map((p) => [p.part, p.totalMinor, p.status])).toEqual([
      [1, "300900", "open"],
      [2, "76700", "open"],
    ]);
    expect(split.splits[1]!.lines).toEqual([
      { name: "Watalappan", quantity: "1", grossMinor: "65000" },
    ]);

    const locked = await cashier.call(linesRoute, "", {
      params: { id: o.id },
      body: { version: split.version, lines: [line("DS01")] },
    });
    expect(locked.status).toBe(409);
    const whole = await pay(cashier, split, "377600");
    expect(whole.status).toBe(409);

    const view = await cashier.call(billRoute, "", { params: { id: split.splits[1]!.billId } });
    expect(view.json).toMatchObject({ kind: "pre_bill", splitPart: 2, splitOf: 2 });

    const p2 = await pay(cashier, split, "100000", split.splits[1]!.billId);
    expect(p2.status, JSON.stringify(p2.json)).toBe(201);
    expect(p2.json).toMatchObject({ kind: "final", splitPart: 2, changeMinor: "23300" });
    expect(p2.json.number).toMatch(/^A-\d{6}$/);
    const mid = await get(cashier, o.id);
    expect(mid.status).toBe("open");
    expect(
      (
        await cashier.call(unsplitRoute, "", {
          params: { id: o.id },
          body: { version: mid.version },
        })
      ).status,
    ).toBe(409);

    const p1 = await pay(cashier, mid, "300900", split.splits[0]!.billId);
    expect(p1.status, JSON.stringify(p1.json)).toBe(201);
    expect((await get(cashier, o.id)).status).toBe("paid");
    const [sum] = await q<{ total: string; n: number }>(sql`
      select sum(total_minor)::text as total, count(*)::int as n from bills
      where order_id = ${o.id} and kind = 'final'`);
    expect(sum).toEqual({ total: "377600", n: 2 });
  });

  it("FR-BIL-02: every item must be placed in full", async () => {
    const o = await takeaway([line("MN01"), line("DS01", "2")]);
    const r = await cashier.call(splitRoute, "", {
      params: { id: o.id },
      body: {
        version: o.version,
        mode: "items",
        parts: 2,
        assignments: [
          { lineId: o.lines[0]!.id, part: 0, quantity: "1" },
          { lineId: o.lines[1]!.id, part: 1, quantity: "1" },
        ],
      },
    });
    expect(r.status).toBe(400);
  });

  it("FR-BIL-03: split equally by 3; the last share absorbs the odd cents; undo while nothing is paid", async () => {
    const o = await takeaway([line("MN01"), line("DS01", "2")]); // 3,776.00
    const s = await cashier.call(splitRoute, "", {
      params: { id: o.id },
      body: { version: o.version, mode: "equal", parts: 3 },
    });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    const parts = (s.json as OrderView).splits.map((p) => p.totalMinor);
    expect(parts).toEqual(["125866", "125866", "125868"]);
    const [check] = await q<{ ok: boolean }>(sql`
      select bool_and(b.net_minor = (select sum(net_minor) from bill_lines where bill_id = b.id)) as ok
      from bills b where b.order_id = ${o.id} and b.split_part is not null`);
    expect(check!.ok).toBe(true);

    const u = await cashier.call(unsplitRoute, "", {
      params: { id: o.id },
      body: { version: (s.json as OrderView).version },
    });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect((u.json as OrderView).splits).toEqual([]);
    const p = await pay(cashier, u.json, "377600");
    expect(p.status).toBe(201);
  });
});
