import { newId } from "@pos/core/id";
import type {
  PaidBillSummary,
  PosArea,
  PosMenu,
  RefundSlipView,
  ReturnableBillView,
} from "@pos/contracts/pos";
import { SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as menuRoute } from "@/app/api/pos/menu/route";
import { GET as tablesRoute } from "@/app/api/pos/tables/route";
import { POST as createRoute } from "@/app/api/orders/route";
import { POST as payRoute } from "@/app/api/orders/[id]/pay/route";
import { GET as billsRoute } from "@/app/api/bills/route";
import { GET as returnableRoute, POST as returnRoute } from "@/app/api/bills/[id]/returns/route";
import { freshLimits, TestClient, finishKitchen } from "../../../../test/client";
import { inTenant } from "../tenant";

/**
 * Returns of paid bills (docs/plans/RET1.md; URS §11; FR-VOID-02, -04;
 * FR-USR-06): always a manager PIN, amounts by share, idempotent.
 */
const enabled = !!process.env.TEST_DATABASE_URL;
const CASHIER = "3333";
const MANAGER = "2222";
const WAITER = "4444";

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

describe.skipIf(!enabled)("RET1 returns (integration)", () => {
  let cashier: TestClient;
  let manager: TestClient;
  let menu: PosMenu;

  const item = (code: string) => menu.items.find((x) => x.code === code)!;
  const line = (code: string, quantity = "1") => ({
    id: newId(),
    itemId: item(code).id,
    quantity,
    addonOptionIds: [],
  });
  const method = (code: string) => menu.paymentMethods.find((m) => m.code === code)!.id;

  /** A dine-in order of 2 × MN01 and 1 × DS01, paid by card. */
  async function paidBill(c: TestClient) {
    const tables = await c.call(tablesRoute, "/api/pos/tables");
    const table = (tables.json.areas as PosArea[])
      .flatMap((a) => a.tables)
      .find((t) => t.status === "free")!;
    const o = await c.call(createRoute, "/api/orders", {
      body: {
        clientId: newId(),
        type: "dine_in",
        tableId: table.id,
        lines: [line("MN01", "2"), line("DS01")],
      },
    });
    expect(o.status, JSON.stringify(o.json)).toBe(201);
    await finishKitchen(SEED_TENANT_ID, o.json.id);
    const p = await c.call(payRoute, "", {
      params: { id: o.json.id },
      body: {
        clientId: newId(),
        version: o.json.version,
        tenders: [
          { methodId: method("CARD"), amountMinor: o.json.totals.totalMinor, cardLast4: "4242" },
        ],
      },
    });
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    return p.json as { billId: string; number: string };
  }

  const returnable = async (c: TestClient, billId: string) =>
    (await c.call(returnableRoute, "", { params: { id: billId } })).json as ReturnableBillView;

  /** Posts a return through W6 with `pin`. */
  const giveBack = (
    c: TestClient,
    billId: string,
    body: Record<string, unknown> & { lines: unknown; methodId: string; reason: string },
    pin = MANAGER,
  ) => {
    const full = { clientId: newId(), ...body };
    return c.callApproved(
      returnRoute,
      "",
      { params: { id: billId }, body: full },
      {
        permission: "bill.refund",
        subjectType: "bill",
        subjectId: billId,
        payload: {
          billId,
          clientId: full.clientId,
          lines: full.lines,
          methodId: full.methodId,
          reason: full.reason,
        },
      },
      pin,
    );
  };

  beforeAll(async () => {
    freshLimits();
    cashier = new TestClient();
    await cashier.enrol();
    expect((await cashier.login(CASHIER)).status).toBe(200);
    manager = new TestClient();
    await manager.enrol();
    expect((await manager.login(MANAGER)).status).toBe(200);
    menu = (await cashier.call(menuRoute, "/api/pos/menu")).json as PosMenu;
    expect(menu.refundReasons).toContain("Wrong item served");
  });
  beforeEach(() => freshLimits());

  it("a cashier returns one of two mains with a manager PIN; amounts by share, recorded and audited", async () => {
    const bill = await paidBill(cashier);
    const view = await returnable(cashier, bill.billId);
    expect(view.blocked).toBeNull();
    expect(view.paidWith).toEqual([expect.objectContaining({ method: "Card" })]);
    const main = view.lines.find((l) => l.name === item("MN01").name)!;
    expect(main).toMatchObject({ quantity: "2", refundedQuantity: "0" });

    const body = {
      clientId: newId(),
      lines: [{ billLineId: main.id, quantity: "1" }],
      methodId: method("CASH"),
      reason: "Wrong item served",
    };
    const asked = await cashier.call(returnRoute, "", { params: { id: bill.billId }, body });
    expect(asked.status).toBe(403);
    expect(asked.json.error).toMatchObject({
      code: "approval_required",
      permission: "bill.refund",
    });
    // A cashier's own PIN can't approve a return.
    const own = await cashier.approve({
      permission: "bill.refund",
      subjectType: "bill",
      subjectId: bill.billId,
      payload: {},
      context: {},
      reasonCode: "x",
      pin: CASHIER,
    });
    expect(own.status).toBe(401);

    const r = await giveBack(cashier, bill.billId, body);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const slip = r.json as RefundSlipView;
    // 1,900.00 + 10% service charge 190.00 + VAT 18% on 2,090.00 = 376.20 → 2,466.20.
    expect(slip).toMatchObject({
      billNumber: bill.number,
      method: "Cash",
      amountMinor: "246620",
      serviceChargeMinor: "19000",
      reason: "Wrong item served",
      requestedBy: "Kasun Jayawardena",
      approvedBy: "Kamal Perera",
      deliveryMinor: "0",
    });
    expect(slip.lines).toEqual([{ name: main.name, quantity: "1", amountMinor: "246620" }]);
    expect(slip.taxes).toEqual([expect.objectContaining({ amountMinor: "37620" })]);

    const [row] = await q<{
      amount_minor: string;
      approved_by: string | null;
      requested_by: string;
    }>(
      sql`select amount_minor::text, approved_by, requested_by from refunds where id = ${slip.refundId}`,
    );
    expect(row!.amount_minor).toBe("246620");
    expect(row!.approved_by).not.toBe(row!.requested_by);
    const audit = await q<{ approver_id: string | null }>(
      sql`select approver_id from audit_log where action = 'bill.refunded' and entity_id = ${bill.billId}`,
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.approver_id).toBe(row!.approved_by);

    // A retry with the same client id returns the same return, without a new PIN (rule 8).
    const again = await cashier.call(returnRoute, "", { params: { id: bill.billId }, body });
    expect(again.status).toBe(201);
    expect(again.json.refundId).toBe(slip.refundId);
    const [n] = await q<{ n: number }>(
      sql`select count(*)::int as n from refunds where bill_id = ${bill.billId}`,
    );
    expect(n!.n).toBe(1);
  });

  it("a manager confirms with their own PIN; returns add up to the bill and can't go past it", async () => {
    const bill = await paidBill(manager);
    const view = await returnable(manager, bill.billId);
    const [main, drink] = [view.lines[0]!, view.lines[1]!];

    const first = await giveBack(manager, bill.billId, {
      lines: [{ billLineId: main.id, quantity: "1" }],
      methodId: method("CARD"),
      cardLast4: "4242",
      reason: "Quality complaint",
    });
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    expect(first.json.approvedBy).toBe("Kamal Perera");
    expect(first.json.cardLast4).toBe("4242");

    const tooMuch = await giveBack(manager, bill.billId, {
      lines: [{ billLineId: main.id, quantity: "2" }],
      methodId: method("CASH"),
      reason: "Other",
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.json.error.message).toMatch(/only 1 left/);

    const rest = await giveBack(manager, bill.billId, {
      lines: [
        { billLineId: main.id, quantity: "1" },
        { billLineId: drink.id, quantity: "1" },
      ],
      methodId: method("CASH"),
      reason: "Overcharged",
    });
    expect(rest.status, JSON.stringify(rest.json)).toBe(201);
    const after = await returnable(manager, bill.billId);
    expect(after.refundedMinor).toBe(after.totalMinor);
    expect(after.returns).toHaveLength(2);
    expect(after.lines.every((l) => l.refundedQuantity === l.quantity)).toBe(true);

    // Card needs the last 4 digits.
    const noDigits = await manager.call(returnRoute, "", {
      params: { id: bill.billId },
      body: {
        clientId: newId(),
        lines: [{ billLineId: main.id, quantity: "1" }],
        methodId: method("CARD"),
        reason: "Other",
      },
    });
    expect(noDigits.status).toBe(400);
  });

  it("lists paid bills by number; waiters can't return", async () => {
    const bill = await paidBill(cashier);
    const list = await cashier.call(billsRoute, `/api/bills?q=${bill.number}`);
    expect(list.status).toBe(200);
    expect((list.json.bills as PaidBillSummary[]).map((b) => b.billId)).toEqual([bill.billId]);
    // One order type at a time (dine-in, takeaway, delivery tabs).
    const dineIn = await cashier.call(billsRoute, "/api/bills?type=dine_in");
    expect((dineIn.json.bills as PaidBillSummary[]).length).toBeGreaterThan(0);
    expect((dineIn.json.bills as PaidBillSummary[]).every((b) => b.type === "dine_in")).toBe(true);
    const takeaway = await cashier.call(billsRoute, `/api/bills?type=takeaway&q=${bill.number}`);
    expect(takeaway.json.bills).toEqual([]);

    const waiter = new TestClient();
    await waiter.enrol();
    await waiter.login(WAITER);
    expect((await waiter.call(billsRoute, "/api/bills")).status).toBe(403);
    expect((await waiter.call(returnableRoute, "", { params: { id: bill.billId } })).status).toBe(
      403,
    );
  });
});
