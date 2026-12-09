import { newId } from "@pos/core/id";
import type { PosArea, PosMenu } from "@pos/contracts/pos";
import { SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as menuRoute } from "@/app/api/pos/menu/route";
import { GET as tablesRoute } from "@/app/api/pos/tables/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/orders/route";
import { GET as getRoute } from "@/app/api/orders/[id]/route";
import { POST as linesRoute } from "@/app/api/orders/[id]/lines/route";
import { POST as voidLineRoute } from "@/app/api/orders/[id]/void-line/route";
import { POST as voidRoute } from "@/app/api/orders/[id]/void/route";
import { POST as payRoute } from "@/app/api/orders/[id]/pay/route";
import { freshLimits, TestClient, finishKitchen } from "../../../../test/client";
import { inTenant } from "../tenant";

/**
 * POS1 order and payment, end to end through the route handlers
 * (docs/plans/POS1.md §5; FR-ORD-03, -04, -10, FR-VOID-01, -02, FR-BIL-05..-08, -13).
 */
const enabled = !!process.env.TEST_DATABASE_URL;
const CASHIER = "3333";
const MANAGER = "2222";
const WAITER = "4444";

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

describe.skipIf(!enabled)("POS1 orders and payment (integration)", () => {
  let cashier: TestClient;
  let waiter: TestClient;
  let menu: PosMenu;

  const item = (code: string) => {
    const i = menu.items.find((x) => x.code === code);
    if (!i) throw new Error(`no item ${code}`);
    return i;
  };
  const option = (group: string, name: string) => {
    const g = menu.addonGroups.find((x) => x.name === group);
    const o = g?.options.find((x) => x.name === name);
    if (!o) throw new Error(`no option ${group}/${name}`);
    return o.id;
  };
  const line = (code: string, quantity = "1", addonOptionIds: string[] = []) => ({
    id: newId(),
    itemId: item(code).id,
    quantity,
    addonOptionIds,
  });
  const cash = () => menu.paymentMethods.find((m) => m.code === "CASH")!.id;
  const card = () => menu.paymentMethods.find((m) => m.code === "CARD")!.id;

  async function freeTable(c: TestClient) {
    const r = await c.call(tablesRoute, "/api/pos/tables");
    const tables = (r.json.areas as PosArea[]).flatMap((a) => a.tables);
    const t = tables.find((x) => x.status === "free");
    if (!t) throw new Error("no free table");
    return t;
  }

  const create = (c: TestClient, body: Record<string, unknown>) =>
    c.call(createRoute, "/api/orders", { body: { clientId: newId(), ...body } });
  const get = (c: TestClient, id: string) =>
    c.call(getRoute, `/api/orders/${id}`, { params: { id } });
  const pay = async (c: TestClient, id: string, body: Record<string, unknown>) => {
    await finishKitchen(SEED_TENANT_ID, id);
    return c.call(payRoute, `/api/orders/${id}/pay`, {
      params: { id },
      body: { clientId: newId(), ...body },
    });
  };

  beforeAll(async () => {
    freshLimits();
    cashier = new TestClient();
    await cashier.enrol();
    expect((await cashier.login(CASHIER)).status).toBe(200);
    waiter = new TestClient();
    await waiter.enrol();
    expect((await waiter.login(WAITER)).status).toBe(200);
    const m = await cashier.call(menuRoute, "/api/pos/menu");
    expect(m.status).toBe(200);
    menu = m.json as PosMenu;
  });
  beforeEach(() => freshLimits());

  it("serves the menu with combos, prices per order type and only offline-safe payment methods", () => {
    expect(item("CB01").isCombo).toBe(true);
    expect(menu.combos[item("CB01").id]!.map((g) => g.name)).toEqual(["Main", "Drink"]);
    expect(menu.discountReasons).toContain("Staff meal");
    expect(menu.priceLists.map((p) => p.name)).toEqual(["Standard", "Delivery"]);
    expect(item("MN01").prices.takeaway).toBe("190000");
    expect(Number(item("MN01").prices.delivery)).toBeGreaterThan(190_000);
    expect(item("RC04").soldOut).toBe(true);
    expect(menu.paymentMethods.map((m) => m.code)).toEqual(["CASH", "CARD", "LANKAQR", "BANK"]);
    expect(menu.totals.taxes[0]).toMatchObject({ ratePercent: "18.0000", inclusive: false });
  });

  it("takeaway: order, cash payment with change, sequential bill number", async () => {
    const r = await create(cashier, {
      type: "takeaway",
      customerName: "Amal",
      lines: [line("MN01"), line("DS01", "2")],
    });
    expect(r.status).toBe(201);
    // 1,900 + 2 × 650 = 3,200.00; no service charge on takeaway; VAT 18% = 576.00.
    expect(r.json.totals).toMatchObject({
      subtotalMinor: "320000",
      serviceChargeMinor: "0",
      exclusiveTaxMinor: "57600",
      roundingMinor: "0",
      totalMinor: "377600",
    });
    expect(r.json.lines.every((l: { status: string }) => l.status === "sent")).toBe(true);

    const p = await pay(cashier, r.json.id, {
      version: r.json.version,
      tenders: [{ methodId: cash(), amountMinor: "500000" }],
    });
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    expect(p.json.number).toMatch(/^A-\d{6}$/);
    expect(p.json.changeMinor).toBe("122400");
    expect(p.json.payments).toEqual([
      expect.objectContaining({ method: "Cash", amountMinor: "377600", tenderedMinor: "500000" }),
    ]);

    const [bill] = await q<{ status: string; total_minor: string; shift_id: string | null }>(
      sql`select status, total_minor::text, shift_id from bills where id = ${p.json.billId}`,
    );
    expect(bill).toEqual({ status: "paid", total_minor: "377600", shift_id: null });
    expect((await get(cashier, r.json.id)).json.status).toBe("paid");

    // The next bill on the same counter takes the next number (FR-BIL-13).
    const r2 = await create(cashier, {
      type: "takeaway",
      customerName: "Bimal",
      lines: [line("HP02")],
    });
    const p2 = await pay(cashier, r2.json.id, {
      version: r2.json.version,
      tenders: [{ methodId: cash(), amountMinor: r2.json.totals.totalMinor }],
    });
    const n = (s: string) => Number(s.slice(2));
    expect(n(p2.json.number)).toBe(n(p.json.number) + 1);
  });

  it("takeaway needs no name and goes by its order number; delivery still needs one (owner 2026-12-08)", async () => {
    const r = await create(cashier, { type: "takeaway", lines: [line("MN01")] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.customerName).toBeNull();
    const [ticket] = await q<{ table_label: string }>(
      sql`select table_label from kitchen_tickets where order_id = ${r.json.id}`,
    );
    expect(ticket?.table_label).toBe(`Takeaway · Order ${r.json.number}`);
    const listed = await cashier.call(listRoute, "/api/orders");
    expect(listed.json.orders.find((o: { id: string }) => o.id === r.json.id)?.label).toBe(
      `Takeaway · Order ${r.json.number}`,
    );

    const d = await create(cashier, {
      type: "delivery",
      customerPhone: "0771234567",
      deliveryAddress: "No. 5, Beach Road",
      lines: [line("MN01")],
    });
    expect(d.status).toBe(400);
    // The database refuses a delivery without a name too (migration 0011).
    const refused = await q(sql`
      update orders set type = 'delivery', customer_phone = '0771234567', delivery_address = 'x'
      where id = ${r.json.id}`).catch((e: Error) => e);
    expect(
      (refused as Error & { cause?: { constraint_name?: string } }).cause?.constraint_name,
    ).toBe("orders_delivery_customer_check");
  });

  it("dine-in: service charge, no rounding (owner 2026-12-09), rounds, kitchen tickets per station, table freed after payment", async () => {
    const table = await freeTable(waiter);
    const r = await create(waiter, {
      type: "dine_in",
      tableId: table.id,
      guests: 2,
      lines: [line("MN01"), line("JC04")],
    });
    expect(r.status).toBe(201);
    // Same table again: refused, the first order stands.
    expect(
      (await create(cashier, { type: "dine_in", tableId: table.id, lines: [line("HP01")] })).status,
    ).toBe(409);

    const added = await waiter.call(linesRoute, `/api/orders/${r.json.id}/lines`, {
      params: { id: r.json.id },
      body: { version: r.json.version, lines: [line("DS01")] },
    });
    expect(added.status).toBe(200);
    expect(added.json.lines.map((l: { roundNumber: number }) => l.roundNumber)).toEqual([1, 1, 2]);
    // 1,900 + 300 + 650 = 2,850; SC 10% = 285; VAT 18% × 3,135 = 564.30; total 3,699.30 to the cent.
    expect(added.json.totals).toMatchObject({
      subtotalMinor: "285000",
      serviceChargeMinor: "28500",
      exclusiveTaxMinor: "56430",
      roundingMinor: "0",
      totalMinor: "369930",
    });

    const tickets = await q<{ station: string; kind: string; n: number }>(sql`
      select s.code as station, t.kind, count(tl.id)::int as n
      from kitchen_tickets t join stations s on s.id = t.station_id
      join kitchen_ticket_lines tl on tl.ticket_id = t.id
      where t.order_id = ${r.json.id} group by s.code, t.kind, t.created_at order by t.created_at, s.code`);
    expect(tickets).toEqual([
      // King Coconut goes to the Juice bar stall (owner 2026-12-10).
      { station: "JUICE", kind: "new", n: 1 },
      { station: "KITCHEN", kind: "new", n: 1 },
      { station: "KITCHEN", kind: "addon", n: 1 },
    ]);
    const [busy] = await q<{ status: string }>(
      sql`select status from dining_tables where id = ${table.id}`,
    );
    expect(busy!.status).toBe("occupied");

    // A waiter can't take payment; the cashier can, from any terminal.
    expect(
      (await pay(waiter, r.json.id, { version: added.json.version, tenders: [] })).status,
    ).toBe(403);
    const p = await pay(cashier, r.json.id, {
      version: added.json.version,
      tenders: [
        { methodId: card(), amountMinor: "200000", cardLast4: "4242" },
        { methodId: cash(), amountMinor: "200000" },
      ],
    });
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    expect(p.json.changeMinor).toBe("30070");
    expect(p.json.totals.roundingMinor).toBe("0");
    expect(p.json.payments).toEqual([
      expect.objectContaining({ method: "Card", amountMinor: "200000", cardLast4: "4242" }),
      expect.objectContaining({ method: "Cash", amountMinor: "169930", changeMinor: "30070" }),
    ]);
    const [free] = await q<{ status: string; current_order_id: string | null }>(
      sql`select status, current_order_id from dining_tables where id = ${table.id}`,
    );
    expect(free).toEqual({ status: "free", current_order_id: null });
    const [lines] = await q<{ n: number; tax: string; sc: string }>(sql`
      select count(*)::int as n, sum(tax_minor)::text as tax, sum(service_charge_minor)::text as sc
      from bill_lines where bill_id = ${p.json.billId}`);
    expect(lines).toEqual({ n: 3, tax: "56430", sc: "28500" });
  });

  it("prices add-ons on the server and enforces required groups (FR-ORD-04)", async () => {
    const missing = await create(cashier, {
      type: "takeaway",
      customerName: "Chamari",
      lines: [line("KT01")],
    });
    expect(missing.status).toBe(400);
    expect(missing.json.error.message).toMatch(/Size/);

    const ok = await create(cashier, {
      type: "takeaway",
      customerName: "Chamari",
      lines: [line("KT01", "1", [option("Size", "Large"), option("Extras", "Cheese")])],
    });
    expect(ok.status).toBe(201);
    expect(ok.json.lines[0]).toMatchObject({
      unitPriceMinor: "170000",
      addons: [
        { name: "Large", priceMinor: "35000" },
        { name: "Cheese", priceMinor: "15000" },
      ],
    });
  });

  it("refuses sold-out items, combos without their choices and unknown items", async () => {
    const sold = await create(cashier, {
      type: "takeaway",
      customerName: "D",
      lines: [line("RC04")],
    });
    expect(sold.status).toBe(409);
    const [combo] = await q<{ id: string }>(sql`select id from menu_items where code = 'CB01'`);
    const c = await create(cashier, {
      type: "takeaway",
      customerName: "D",
      lines: [{ id: newId(), itemId: combo!.id, quantity: "1" }],
    });
    expect(c.status).toBe(400);
    const unknown = await create(cashier, {
      type: "takeaway",
      customerName: "D",
      lines: [{ id: newId(), itemId: newId(), quantity: "1" }],
    });
    expect(unknown.status).toBe(400);
  });

  it("is idempotent: a repeated create, round or payment changes nothing (CLAUDE.md rule 8)", async () => {
    const body = { clientId: newId(), type: "takeaway", customerName: "E", lines: [line("HP03")] };
    const a = await cashier.call(createRoute, "/api/orders", { body });
    const b = await cashier.call(createRoute, "/api/orders", { body });
    expect(b.json.id).toBe(a.json.id);

    const round = { version: a.json.version, lines: [line("HP04")] };
    const r1 = await cashier.call(linesRoute, "", { params: { id: a.json.id }, body: round });
    const r2 = await cashier.call(linesRoute, "", { params: { id: a.json.id }, body: round });
    expect(r2.status).toBe(200);
    expect(r2.json.lines).toHaveLength(2);
    expect(r2.json.version).toBe(r1.json.version);

    const payBody = {
      clientId: newId(),
      version: r1.json.version,
      tenders: [{ methodId: cash(), amountMinor: "200000" }],
    };
    await finishKitchen(SEED_TENANT_ID, a.json.id);
    const p1 = await cashier.call(payRoute, "", { params: { id: a.json.id }, body: payBody });
    const p2 = await cashier.call(payRoute, "", { params: { id: a.json.id }, body: payBody });
    expect(p1.status).toBe(201);
    expect(p2.json.number).toBe(p1.json.number);
    const [n] = await q<{ n: number }>(
      sql`select count(*)::int as n from payments p join bills b on b.id = p.bill_id where b.order_id = ${a.json.id}`,
    );
    expect(n!.n).toBe(1);
  });

  it("refuses a stale version with the name of who changed it (CLAUDE.md rule 15)", async () => {
    const a = await create(cashier, { type: "takeaway", customerName: "F", lines: [line("HP05")] });
    await waiter.call(linesRoute, "", {
      params: { id: a.json.id },
      body: { version: a.json.version, lines: [line("HP06")] },
    });
    const stale = await cashier.call(linesRoute, "", {
      params: { id: a.json.id },
      body: { version: a.json.version, lines: [line("HP01")] },
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.message).toMatch(/changed by Nimal Silva/);
  });

  it("checks payments: card needs its last 4 digits, non-cash can't exceed the total, the total must be covered", async () => {
    const a = await create(cashier, { type: "takeaway", customerName: "G", lines: [line("DS02")] });
    const v = a.json.version;
    const total = a.json.totals.totalMinor as string;
    const status = async (tenders: unknown[]) =>
      (await pay(cashier, a.json.id, { version: v, tenders })).status;
    expect(await status([{ methodId: card(), amountMinor: total }])).toBe(400);
    expect(await status([{ methodId: card(), amountMinor: "99999999", cardLast4: "1111" }])).toBe(
      400,
    );
    expect(await status([{ methodId: cash(), amountMinor: "100" }])).toBe(400);
    const [account] = await q<{ id: string }>(
      sql`select id from payment_methods where code = 'ACCOUNT'`,
    );
    expect(await status([{ methodId: account!.id, amountMinor: total }])).toBe(400);
    expect(await status([{ methodId: card(), amountMinor: total, cardLast4: "1111" }])).toBe(201);
  });

  it("voids a sent line with manager approval, records it, and sends a CANCEL ticket (FR-VOID-01, -02)", async () => {
    const a = await create(waiter, {
      type: "takeaway",
      customerName: "H",
      lines: [line("MN01"), line("DS01")],
    });
    const target = a.json.lines[0].id as string;
    const body = {
      version: a.json.version,
      lineId: target,
      reason: "Customer changed mind",
      made: false,
    };
    const asked = await waiter.call(voidLineRoute, "", { params: { id: a.json.id }, body });
    expect(asked.status).toBe(403);
    expect(asked.json.error).toMatchObject({
      code: "approval_required",
      permission: "order.void_line",
    });

    const grant = await waiter.approve({
      permission: "order.void_line",
      subjectType: "order_line",
      subjectId: target,
      payload: { orderId: a.json.id, lineId: target, reason: body.reason, made: false },
      reasonCode: body.reason,
      pin: MANAGER,
    });
    expect(grant.status).toBe(201);
    const done = await waiter.call(voidLineRoute, "", {
      params: { id: a.json.id },
      body,
      headers: waiter.withApproval(grant.json.approvalToken),
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.lines[0].status).toBe("voided");
    expect(done.json.totals.subtotalMinor).toBe("65000");

    const [v] = await q<{ value_minor: string; made: boolean; approved_by: string | null }>(
      sql`select value_minor::text, made, approved_by from voids where order_line_id = ${target}`,
    );
    expect(v).toMatchObject({ value_minor: "190000", made: false });
    expect(v!.approved_by).toBeTruthy();
    const [cancel] = await q<{ n: number }>(sql`
      select count(*)::int as n from kitchen_tickets where order_id = ${a.json.id} and kind = 'cancel'`);
    expect(cancel!.n).toBe(1);
  });

  it("voids a whole order (a manager confirms with their own PIN, owner 2026-12-09) and frees its table", async () => {
    const manager = new TestClient();
    await manager.enrol();
    await manager.login(MANAGER);
    const table = await freeTable(manager);
    const a = await create(manager, { type: "dine_in", tableId: table.id, lines: [line("SP01")] });
    const body = { version: a.json.version, reason: "Wrong table", made: true };
    const asked = await manager.call(voidRoute, "", { params: { id: a.json.id }, body });
    expect(asked.json.error).toMatchObject({ code: "approval_required" });
    const r = await manager.callApproved(
      voidRoute,
      "",
      { params: { id: a.json.id }, body },
      {
        permission: "order.void_order",
        subjectType: "order",
        subjectId: a.json.id,
        payload: { orderId: a.json.id, reason: "Wrong table", made: true },
      },
      MANAGER,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const [approved] = await q<{ approved_by: string | null; user_id: string }>(sql`
      select approver_id as approved_by, user_id from audit_log
      where entity_id = ${a.json.id} and action = 'order.voided'`);
    expect(approved!.approved_by).toBe(approved!.user_id);
    const [o] = await q<{ status: string }>(sql`select status from orders where id = ${a.json.id}`);
    expect(o!.status).toBe("voided");
    const [t] = await q<{ status: string }>(
      sql`select status from dining_tables where id = ${table.id}`,
    );
    expect(t!.status).toBe("free");
    const list = await manager.call(listRoute, "/api/orders");
    expect(list.json.orders.some((x: { id: string }) => x.id === a.json.id)).toBe(false);
    // Paying a voided order is refused.
    const late = await pay(manager, a.json.id, {
      version: a.json.version + 1,
      tenders: [{ methodId: cash(), amountMinor: "100000" }],
    });
    expect(late.status).toBe(409);
    expect(late.json.error.message).toMatch(/already voided/);
  });

  it("voiding the last item closes the empty order and frees its table (owner 2026-12-09)", async () => {
    const manager = new TestClient();
    await manager.enrol();
    await manager.login(MANAGER);
    const table = await freeTable(manager);
    const a = await create(manager, {
      type: "dine_in",
      tableId: table.id,
      lines: [line("SP01"), line("DS01")],
    });
    const [first, second] = a.json.lines.map((l: { id: string }) => l.id) as [string, string];
    const voidLine = (version: number, lineId: string, made: boolean) =>
      manager.callApproved(
        voidLineRoute,
        "",
        { params: { id: a.json.id }, body: { version, lineId, reason: "Wrong item", made } },
        {
          permission: "order.void_line",
          subjectType: "order_line",
          subjectId: lineId,
          payload: { orderId: a.json.id, lineId, reason: "Wrong item", made },
        },
        MANAGER,
      );
    const one = await voidLine(a.json.version, first, false);
    expect(one.status, JSON.stringify(one.json)).toBe(200);
    expect(one.json.status).toBe("open");
    const last = await voidLine(one.json.version, second, true);
    expect(last.status, JSON.stringify(last.json)).toBe(200);
    expect(last.json.status).toBe("voided");
    const [o] = await q<{ status: string; void_reason: string }>(
      sql`select status, void_reason from orders where id = ${a.json.id}`,
    );
    expect(o).toMatchObject({ status: "voided", void_reason: "Wrong item" });
    const [t] = await q<{ status: string }>(
      sql`select status from dining_tables where id = ${table.id}`,
    );
    expect(t!.status).toBe("free");
    const audit = await q<{ action: string }>(
      sql`select action from audit_log where entity_id = ${a.json.id} and action = 'order.voided'`,
    );
    expect(audit).toHaveLength(1);
  });

  it("lists running orders with their totals, and writes the audit trail", async () => {
    const a = await create(cashier, {
      type: "takeaway",
      customerName: "Ishara",
      lines: [line("JC04")],
    });
    const list = await cashier.call(listRoute, "/api/orders");
    expect(list.json.orders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: a.json.id, label: "Takeaway · Ishara", totalMinor: "35400" }),
      ]),
    );
    const actions = await q<{ action: string }>(
      sql`select action from audit_log where entity_id = ${a.json.id}`,
    );
    expect(actions.map((x) => x.action)).toContain("order.created");
  });
});
