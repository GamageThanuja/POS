import { newId } from "@pos/core/id";
import type { OrderView, PosMenu } from "@pos/contracts/pos";
import { SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as menuRoute } from "@/app/api/pos/menu/route";
import { POST as createRoute } from "@/app/api/orders/route";
import { POST as linesRoute } from "@/app/api/orders/[id]/lines/route";
import { POST as discountRoute } from "@/app/api/orders/[id]/discount/route";
import { POST as priceRoute } from "@/app/api/orders/[id]/line-price/route";
import { POST as priceListRoute } from "@/app/api/orders/[id]/price-list/route";
import { POST as voidLineRoute } from "@/app/api/orders/[id]/void-line/route";
import { POST as payRoute } from "@/app/api/orders/[id]/pay/route";
import { freshLimits, TestClient, finishKitchen } from "../../../../test/client";
import { inTenant } from "../tenant";

/**
 * POS2 order screen, slice A (docs/plans/POS2.md): manual discounts with role
 * limits (FR-PRM-03), price change (FR-ORD-02), price lists (FR-PRM-01), open
 * items (FR-ORD-23) and combos (FR-ORD-05), through the route handlers.
 */
const enabled = !!process.env.TEST_DATABASE_URL;
const CASHIER = "3333";
const MANAGER = "2222";
const WAITER = "4444";

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

describe.skipIf(!enabled)("POS2 discounts, prices, open items and combos (integration)", () => {
  let cashier: TestClient;
  let waiter: TestClient;
  let manager: TestClient;
  let menu: PosMenu;

  const item = (code: string) => {
    const i = menu.items.find((x) => x.code === code);
    if (!i) throw new Error(`no item ${code}`);
    return i;
  };
  const line = (code: string, quantity = "1") => ({ id: newId(), itemId: item(code).id, quantity });
  const takeaway = async (c: TestClient, lines: unknown[]) => {
    const r = await c.call(createRoute, "/api/orders", {
      body: { clientId: newId(), type: "takeaway", customerName: "T", lines },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json as OrderView;
  };
  const discount = (c: TestClient, o: OrderView, body: Record<string, unknown>, token?: string) =>
    c.call(discountRoute, "", {
      params: { id: o.id },
      body: { version: o.version, lineId: null, reason: "Regular customer", ...body },
      ...(token ? { headers: c.withApproval(token) } : {}),
    });

  beforeAll(async () => {
    freshLimits();
    cashier = new TestClient();
    await cashier.enrol();
    expect((await cashier.login(CASHIER)).status).toBe(200);
    waiter = new TestClient();
    await waiter.enrol();
    expect((await waiter.login(WAITER)).status).toBe(200);
    manager = new TestClient();
    await manager.enrol();
    expect((await manager.login(MANAGER)).status).toBe(200);
    menu = (await cashier.call(menuRoute, "/api/pos/menu")).json as PosMenu;
  });
  beforeEach(() => freshLimits());

  it("FR-PRM-03: a bill discount within the cashier's 10% goes through and reaches the bill", async () => {
    const o = await takeaway(cashier, [line("MN01")]); // 1,900.00
    const d = await discount(cashier, o, { discount: { kind: "percent", value: "10" } });
    expect(d.status, JSON.stringify(d.json)).toBe(200);
    // 1,900 − 190 = 1,710; VAT 18% = 307.80; total 2,017.80 (no rounding).
    expect(d.json.totals).toMatchObject({
      subtotalMinor: "190000",
      billDiscountMinor: "19000",
      discountMinor: "19000",
      exclusiveTaxMinor: "30780",
      totalMinor: "201780",
    });
    expect(d.json.billDiscount).toEqual({
      kind: "percent",
      value: "10",
      reason: "Regular customer",
    });

    const cash = menu.paymentMethods.find((m) => m.code === "CASH")!.id;
    await finishKitchen(SEED_TENANT_ID, o.id);
    const p = await cashier.call(payRoute, "", {
      params: { id: o.id },
      body: {
        version: d.json.version,
        clientId: newId(),
        tenders: [{ methodId: cash, amountMinor: "201780" }],
      },
    });
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    const [bill] = await q<{ discount_minor: string; net_minor: string }>(
      sql`select discount_minor::text, net_minor::text from bills where id = ${p.json.billId}`,
    );
    expect(bill).toEqual({ discount_minor: "19000", net_minor: "171000" });
  });

  it("FR-PRM-03: above the limit needs a manager approval bound to exactly that discount", async () => {
    const o = await takeaway(waiter, [line("MN01")]);
    const body = { discount: { kind: "amount", value: "20000" } }; // 200 of 1,900 = 10.53% > waiter 5%
    const asked = await discount(waiter, o, body);
    expect(asked.status).toBe(403);
    expect(asked.json.error.code).toBe("approval_required");

    const grant = await waiter.approve({
      permission: "order.discount",
      subjectType: "order",
      subjectId: o.id,
      context: { percent: "10.53" },
      payload: { orderId: o.id, lineId: null, discount: body.discount, reason: "Regular customer" },
      reasonCode: "Regular customer",
      pin: MANAGER,
    });
    expect(grant.status, JSON.stringify(grant.json)).toBe(201);
    // A token for 200 does not buy 300.
    const other = await discount(
      waiter,
      o,
      { discount: { kind: "amount", value: "30000" } },
      grant.json.approvalToken,
    );
    expect(other.status).toBe(403);
    const done = await discount(waiter, o, body, grant.json.approvalToken);
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.totals.billDiscountMinor).toBe("20000");
    const [row] = await q<{ approved_by: string | null }>(
      sql`select approved_by from discounts where order_id = ${o.id} and removed_at is null`,
    );
    expect(row!.approved_by).toBeTruthy();

    // Removing it needs no approval and is audited.
    const removed = await discount(waiter, done.json as OrderView, {
      discount: null,
      reason: "Customer changed mind",
    });
    expect(removed.status).toBe(200);
    expect(removed.json.billDiscount).toBeNull();
    const audit = await q<{ action: string }>(
      sql`select action from audit_log where entity_id = ${o.id} and action like 'order.discount%' order by at`,
    );
    expect(audit.map((a) => a.action)).toEqual([
      "order.discount_applied",
      "order.discount_removed",
    ]);
  });

  it("FR-PRM-03: a line discount applies to that line only; more than the line is refused", async () => {
    const o = await takeaway(cashier, [line("MN01"), line("DS01")]);
    const mn = o.lines.find((l) => l.name === "Fish & Chips")!;
    const tooMuch = await discount(cashier, o, {
      lineId: mn.id,
      discount: { kind: "amount", value: "999999" },
    });
    expect(tooMuch.status).toBe(400);
    const d = await discount(cashier, o, {
      lineId: mn.id,
      discount: { kind: "percent", value: "5" },
    });
    expect(d.status, JSON.stringify(d.json)).toBe(200);
    const after = (d.json as OrderView).lines.find((l) => l.id === mn.id)!;
    expect(after.discount).toEqual({ kind: "percent", value: "5", reason: "Regular customer" });
    expect(after.discountMinor).toBe("9500");
    expect(d.json.totals.lineDiscountMinor).toBe("9500");
  });

  it("FR-ORD-02: a cashier's price change needs a manager; the line is marked overridden", async () => {
    const o = await takeaway(cashier, [line("DS01")]);
    const l = o.lines[0]!;
    const body = {
      version: o.version,
      lineId: l.id,
      unitPriceMinor: "50000",
      reason: "Manager special",
    };
    const asked = await cashier.call(priceRoute, "", { params: { id: o.id }, body });
    expect(asked.json.error?.code).toBe("approval_required");
    const done = await manager.call(priceRoute, "", { params: { id: o.id }, body });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.lines[0]).toMatchObject({ unitPriceMinor: "50000", priceOverridden: true });
  });

  it("FR-PRM-01: picking the Delivery list reprices menu lines, keeping add-ons; hand prices stay", async () => {
    const size = menu.addonGroups.find((g) => g.name === "Size")!;
    const large = size.options.find((x) => x.name === "Large")!;
    const o = await takeaway(cashier, [
      { ...line("KT01"), addonOptionIds: [large.id] },
      line("DS01"),
    ]);
    const kottu = o.lines.find((l) => l.name === "Chicken Kottu")!;
    const base = BigInt(item("KT01").prices.takeaway);
    const delivery = menu.priceLists.find((p) => p.name === "Delivery")!.id;
    const r = await cashier.call(priceListRoute, "", {
      params: { id: o.id },
      body: { version: o.version, priceListId: delivery },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const after = (r.json as OrderView).lines.find((l) => l.id === kottu.id)!;
    expect(BigInt(after.unitPriceMinor) - BigInt(kottu.unitPriceMinor)).toBe(
      BigInt(item("KT01").prices.delivery) - base,
    );
    expect(r.json.priceList).toEqual({ id: delivery, name: "Delivery" });
  });

  it("FR-ORD-23: open items within the waiter's Rs. 2,000 go through; above it need a manager", async () => {
    const tax = menu.taxGroups[0]!.id;
    const kitchen = menu.stations.find((s) => s.name === "Food stall")!.id;
    const fish = {
      id: newId(),
      quantity: "1",
      open: { name: "Fish of the day", priceMinor: "150000", stationId: kitchen, taxGroupId: tax },
    };
    const o = await takeaway(waiter, [fish]);
    expect(o.lines[0]).toMatchObject({
      name: "Fish of the day",
      isOpenItem: true,
      unitPriceMinor: "150000",
    });
    const [ticket] = await q<{ n: number }>(
      sql`select count(*)::int as n from kitchen_ticket_lines where order_line_id = ${fish.id}`,
    );
    expect(ticket!.n).toBe(1);

    const corkage = {
      id: newId(),
      quantity: "1",
      open: { name: "Corkage", priceMinor: "300000", stationId: null, taxGroupId: tax },
    };
    const body = { version: o.version, lines: [corkage] };
    const asked = await waiter.call(linesRoute, "", { params: { id: o.id }, body });
    expect(asked.json.error?.code).toBe("approval_required");
    const grant = await waiter.approve({
      permission: "order.open_item",
      subjectType: "order_line",
      subjectId: corkage.id,
      context: { amountMinor: "300000" },
      payload: [{ id: corkage.id, name: "Corkage", priceMinor: "300000" }],
      reasonCode: "Other",
      reasonNote: "Wine brought in",
      pin: MANAGER,
    });
    expect(grant.status, JSON.stringify(grant.json)).toBe(201);
    const done = await waiter.call(linesRoute, "", {
      params: { id: o.id },
      body,
      headers: waiter.withApproval(grant.json.approvalToken),
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    // "No ticket": nothing printed for corkage.
    const [none] = await q<{ n: number }>(
      sql`select count(*)::int as n from kitchen_ticket_lines where order_line_id = ${corkage.id}`,
    );
    expect(none!.n).toBe(0);
  });

  it("FR-ORD-05: a combo is priced with its extras and each part goes to its own station; voiding it voids the parts", async () => {
    const combo = item("CB01");
    const choice = (code: string) => item(code).id;
    const c = { ...line("CB01"), comboItemIds: [choice("JC08"), choice("RC08")] };
    const o = await takeaway(cashier, [c]);
    // 1,950 + fish 100 + coke 50 = 2,100.
    const parent = o.lines.find((l) => l.id === c.id)!;
    expect(parent).toMatchObject({
      name: combo.name,
      unitPriceMinor: "210000",
      parentLineId: null,
    });
    const parts = o.lines.filter((l) => l.parentLineId === c.id);
    expect(parts.map((p) => [p.name, p.unitPriceMinor])).toEqual([
      ["Rice & Curry (Fish)", "0"],
      ["Coca-Cola 330ml", "0"],
    ]);
    expect(o.totals.subtotalMinor).toBe("210000");
    const stations = await q<{ code: string }>(sql`
      select s.code from kitchen_tickets t join stations s on s.id = t.station_id
      where t.order_id = ${o.id} order by s.code`);
    expect(stations.map((s) => s.code)).toEqual(["JUICE", "KITCHEN"]);

    const missing = await cashier.call(createRoute, "/api/orders", {
      body: {
        clientId: newId(),
        type: "takeaway",
        customerName: "T",
        lines: [{ ...line("CB01"), comboItemIds: [choice("JC08")] }],
      },
    });
    expect(missing.status).toBe(400);
    expect(missing.json.error.message).toContain("Main");

    // Every void asks for a PIN, a manager's own included (owner 2026-12-09).
    const voidLine = (lineId: string) =>
      manager.callApproved(
        voidLineRoute,
        "",
        {
          params: { id: o.id },
          body: { version: o.version, lineId, reason: "Other", made: false },
        },
        {
          permission: "order.void_line",
          subjectType: "order_line",
          subjectId: lineId,
          payload: { orderId: o.id, lineId, reason: "Other", made: false },
        },
        MANAGER,
      );
    const partVoid = await voidLine(parts[0]!.id);
    expect(partVoid.status).toBe(400);
    const v = await voidLine(c.id);
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    expect((v.json as OrderView).lines.every((l) => l.status === "voided")).toBe(true);
  });
});
