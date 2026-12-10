import { newId } from "@pos/core/id";
import type { KdsCard, KdsView } from "@pos/contracts/kds";
import type { OrderView, PosArea, PosMenu } from "@pos/contracts/pos";
import { SEED_TENANT_ID } from "@pos/db/seed-data";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as kdsRoute } from "@/app/api/kds/route";
import { POST as soldOutRoute } from "@/app/api/kds/sold-out/route";
import { POST as acceptRoute } from "@/app/api/kds/tickets/[id]/accept/route";
import { POST as finishRoute } from "@/app/api/kds/tickets/[id]/finish/route";
import { POST as lineRoute } from "@/app/api/kds/tickets/[id]/line/route";
import { POST as recallRoute } from "@/app/api/kds/tickets/[id]/recall/route";
import { POST as rejectRoute } from "@/app/api/kds/tickets/[id]/reject/route";
import { POST as serveRoute } from "@/app/api/kds/tickets/[id]/serve/route";
import { GET as ordersRoute, POST as createRoute } from "@/app/api/orders/route";
import { GET as orderRoute } from "@/app/api/orders/[id]/route";
import { POST as payRoute } from "@/app/api/orders/[id]/pay/route";
import { POST as moveLinesRoute } from "@/app/api/orders/[id]/move-lines/route";
import { POST as voidLineRoute } from "@/app/api/orders/[id]/void-line/route";
import { GET as menuRoute } from "@/app/api/pos/menu/route";
import { GET as tablesRoute } from "@/app/api/pos/tables/route";
import { freshLimits, TestClient } from "../../../../test/client";
import { inTenant } from "../tenant";

/** Kitchen display (docs/plans/M6.md; URS §7, W9; FR-KIT-03..-15). */
const enabled = !!process.env.TEST_DATABASE_URL;
const KITCHEN = "5555";
const MANAGER = "2222";
const WAITER = "4444";

const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  inTenant(SEED_TENANT_ID, async (tx) => [...(await tx.execute<T>(query))]);

describe.skipIf(!enabled)("M6 kitchen display (integration)", () => {
  let waiter: TestClient;
  let kitchen: TestClient;
  let manager: TestClient;
  let menu: PosMenu;

  const item = (code: string) => menu.items.find((x) => x.code === code)!;
  const line = (code: string, quantity = "1") => ({
    id: newId(),
    itemId: item(code).id,
    quantity,
    addonOptionIds: [],
  });

  async function send(name: string, codes: string[]) {
    const o = await waiter.call(createRoute, "/api/orders", {
      body: {
        clientId: newId(),
        type: "takeaway",
        customerName: name,
        lines: codes.map((c) => line(c)),
      },
    });
    expect(o.status, JSON.stringify(o.json)).toBe(201);
    return o.json as OrderView;
  }
  const screen = async (c: TestClient, station?: string) =>
    (await c.call(kdsRoute, `/api/kds${station ? `?station=${station}` : ""}`)).json as KdsView;
  const cardOf = (v: KdsView, o: { id: string }) =>
    v.cards.find((c) => c.orderId === o.id && c.kind === "new")!;
  const total = (v: KdsView, code: string) =>
    Number(v.totals.find((t) => t.name === item(code).name)?.quantity ?? 0);
  const post = (
    route: typeof acceptRoute,
    card: KdsCard,
    body: Record<string, unknown> = {},
    c = kitchen,
  ) => c.call(route, "", { params: { id: card.id }, body: { version: card.version, ...body } });

  beforeAll(async () => {
    freshLimits();
    waiter = new TestClient();
    await waiter.enrol();
    expect((await waiter.login(WAITER)).status).toBe(200);
    kitchen = new TestClient();
    await kitchen.enrol();
    await kitchen.setKind("kds");
    expect((await kitchen.login(KITCHEN)).status).toBe(200);
    manager = new TestClient();
    await manager.enrol();
    expect((await manager.login(MANAGER)).status).toBe(200);
    menu = (await waiter.call(menuRoute, "/api/pos/menu")).json as PosMenu;
  });
  beforeEach(() => freshLimits());

  it("a sent order reaches the kitchen as New; accept, tick to Ready, serve, recall; the waiter follows", async () => {
    const fishBefore = total(await screen(kitchen), "MN01");
    const o = await send("Kasun", ["MN01", "DS01", "BR01"]);
    const view = await screen(kitchen);
    expect(view.station.name).toBe("Food stall");
    expect(view.estimateChoicesMin).toEqual([10, 15, 20, 30]);
    let card = cardOf(view, o);
    expect(card).toMatchObject({
      status: "new",
      label: "Takeaway · Kasun",
      waiter: expect.any(String),
    });
    expect(card.lines.map((l) => l.name).sort()).toEqual(
      [item("MN01").name, item("DS01").name].sort(),
    );
    expect(total(view, "MN01")).toBe(fishBefore + 1);

    // The bar accepts automatically (FR-KIT-14): its card starts Cooking.
    const bar = view.stations.find((s) => s.name === "Bar")!;
    const barCard = cardOf(await screen(kitchen, bar.id), o);
    expect(barCard.status).toBe("cooking");

    expect(
      (await waiter.call(orderRoute, "", { params: { id: o.id } })).json.kitchen,
    ).toMatchObject({
      status: "new",
    });

    // Ticking before accepting is refused.
    expect((await post(lineRoute, card, { lineId: card.lines[0]!.id, done: true })).status).toBe(
      409,
    );
    const accepted = await post(acceptRoute, card, { estimateMin: 15 });
    expect(accepted.status, JSON.stringify(accepted.json)).toBe(200);
    // A second tap on the same version is stale (rule 15).
    expect((await post(acceptRoute, card, { estimateMin: 15 })).status).toBe(409);

    card = cardOf(await screen(kitchen), o);
    expect(card).toMatchObject({ status: "cooking", estimateMin: 15, acceptedBy: "Sunil Bandara" });
    const waiterView = (await waiter.call(orderRoute, "", { params: { id: o.id } }))
      .json as OrderView;
    expect(waiterView.kitchen.stations).toEqual(
      expect.arrayContaining([expect.objectContaining({ station: "Food stall", estimateMin: 15 })]),
    );

    for (const l of card.lines) {
      const r = await post(lineRoute, card, { lineId: l.id, done: true });
      expect(r.status).toBe(200);
      card = cardOf(await screen(kitchen), o);
    }
    expect(card.status).toBe("ready");
    // Unticking goes back to Cooking, ticking again to Ready.
    await post(lineRoute, card, { lineId: card.lines[0]!.id, done: false });
    card = cardOf(await screen(kitchen), o);
    expect(card.status).toBe("cooking");
    await post(lineRoute, card, { lineId: card.lines[0]!.id, done: true });
    card = cardOf(await screen(kitchen), o);
    expect(card.status).toBe("ready");

    // Finish moves a cooking card to Ready in one tap, every item done (owner 2026-12-10).
    const barCooking = cardOf(await screen(kitchen, bar.id), o);
    expect((await post(finishRoute, barCooking)).status).toBe(200);
    const barNow = cardOf(await screen(kitchen, bar.id), o);
    expect(barNow.status).toBe("ready");
    expect(barNow.lines.every((l) => l.state === "done")).toBe(true);
    expect((await post(finishRoute, barNow)).status).toBe(409);
    expect((await post(serveRoute, barNow)).status).toBe(200);
    expect((await post(serveRoute, card)).status).toBe(200);
    const list = (await waiter.call(ordersRoute, "/api/orders")).json.orders as {
      id: string;
      kitchen: string | null;
    }[];
    expect(list.find((x) => x.id === o.id)?.kitchen).toBe("served");

    card = cardOf(await screen(kitchen), o);
    expect(card.status).toBe("completed");
    expect((await post(recallRoute, card)).status).toBe(200);
    expect(cardOf(await screen(kitchen), o).status).toBe("ready");

    // Past the window, no recall.
    card = cardOf(await screen(kitchen), o);
    await post(serveRoute, card);
    await q(
      sql`update kitchen_tickets set completed_at = now() - interval '31 minutes' where id = ${card.id}`,
    );
    card = cardOf(await screen(kitchen), o);
    expect((await post(recallRoute, card)).status).toBe(409);

    const audit = await q<{ action: string }>(sql`
      select action from audit_log where entity_id = ${card.id} order by created_at`);
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["kds.accepted", "kds.item_done", "kds.served", "kds.recalled"]),
    );
  });

  it("rejects a line with a reason; the waiter sees it; a void strikes it and a CANCEL card is cleared", async () => {
    const o = await send("Ruwan", ["MN01", "DS01"]);
    const before = await screen(kitchen);
    let card = cardOf(before, o);
    const fish = card.lines.find((l) => l.name === item("MN01").name)!;
    const r = await post(rejectRoute, card, { lineId: fish.id, reason: "Out of stock" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);

    const after = (await waiter.call(orderRoute, "", { params: { id: o.id } })).json as OrderView;
    const sold = after.lines.find((l) => l.itemId === item("MN01").id)!;
    expect(sold.kitchenRejected).toBe("Out of stock");

    // The waiter voids the other item with the manager PIN; the card strikes it.
    const dessert = after.lines.find((l) => l.itemId === item("DS01").id)!;
    const body = {
      version: after.version,
      lineId: dessert.id,
      reason: "Customer changed mind",
      made: false,
    };
    const v = await waiter.callApproved(
      voidLineRoute,
      "",
      { params: { id: o.id }, body },
      {
        permission: "order.void_line",
        subjectType: "order_line",
        subjectId: dessert.id,
        payload: { orderId: o.id, lineId: dessert.id, reason: body.reason, made: false },
      },
      MANAGER,
    );
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const view = await screen(kitchen);
    card = cardOf(view, o);
    expect(card.lines.map((l) => l.state).sort()).toEqual(["rejected", "voided"]);
    // Nothing is left to cook on it: OK clears it without accepting.
    expect((await post(serveRoute, card)).status).toBe(200);
    // Neither the rejected nor the voided item is left to cook (FR-KIT-03).
    expect(total(view, "DS01")).toBe(total(before, "DS01") - 1);
    expect(total(view, "MN01")).toBe(total(before, "MN01") - 1);

    const cancel = view.cards.find((c) => c.orderId === o.id && c.kind === "cancel")!;
    expect(cancel.status).toBe("new");
    expect((await post(acceptRoute, cancel, { estimateMin: null })).status).toBe(409);
    expect((await post(serveRoute, cancel)).status).toBe(200);
    expect((await screen(kitchen)).cards.find((c) => c.id === cancel.id)?.status).toBe("completed");
  });

  it("a finished dine-in order shows Ready on the floor plan and the open orders until served (owner 2026-12-10)", async () => {
    const tables = async () =>
      ((await waiter.call(tablesRoute, "/api/pos/tables")).json.areas as PosArea[]).flatMap(
        (a) => a.tables,
      );
    const free = (await tables()).find((t) => t.status === "free")!;
    const o = (
      await waiter.call(createRoute, "/api/orders", {
        body: {
          clientId: newId(),
          type: "dine_in",
          tableId: free.id,
          guests: 2,
          lines: [line("MN01")],
        },
      })
    ).json as OrderView;
    const onTable = async () => (await tables()).find((t) => t.id === free.id)!.order!;
    expect(await onTable()).toMatchObject({ kitchen: "new", kitchenReady: [] });

    let card = cardOf(await screen(kitchen), o);
    await post(acceptRoute, card, { estimateMin: 10 });
    expect((await onTable()).kitchen).toBe("cooking");
    card = cardOf(await screen(kitchen), o);
    await post(finishRoute, card);
    expect(await onTable()).toMatchObject({ kitchen: "ready", kitchenReady: ["Food stall"] });
    const listed = async () =>
      (
        (await waiter.call(ordersRoute, "/api/orders")).json.orders as {
          id: string;
          kitchenReady: string[];
        }[]
      ).find((x) => x.id === o.id)!;
    expect((await listed()).kitchenReady).toEqual(["Food stall"]);

    card = cardOf(await screen(kitchen), o);
    await post(serveRoute, card);
    expect(await onTable()).toMatchObject({ kitchen: "served", kitchenReady: [] });
    expect((await listed()).kitchenReady).toEqual([]);
  });

  it("an order is paid only once the kitchen has finished it (owner 2026-12-10)", async () => {
    const o = await send("Dilan", ["MN01", "BR01"]);
    const cash = menu.paymentMethods.find((m) => m.code === "CASH")!.id;
    const pay = async () => {
      const now = (await manager.call(orderRoute, "", { params: { id: o.id } })).json as OrderView;
      return {
        view: now,
        res: await manager.call(payRoute, "", {
          params: { id: o.id },
          body: {
            clientId: newId(),
            version: now.version,
            tenders: [{ methodId: cash, amountMinor: now.totals.totalMinor }],
          },
        }),
      };
    };
    // The bar accepted on its own and the kitchen hasn't started: no payment.
    let attempt = await pay();
    expect(attempt.view.kitchen.preparing).toBe(true);
    expect(attempt.res.status).toBe(409);
    expect(attempt.res.json.error.message).toMatch(/still preparing order/);

    // The bar finishes; the kitchen is still cooking.
    const bar = (await screen(kitchen)).stations.find((s) => s.name === "Bar")!;
    await post(finishRoute, cardOf(await screen(kitchen, bar.id), o));
    let card = cardOf(await screen(kitchen), o);
    await post(acceptRoute, card, { estimateMin: 10 });
    expect((await pay()).res.status).toBe(409);

    card = cardOf(await screen(kitchen), o);
    await post(finishRoute, card);
    attempt = await pay();
    expect(attempt.view.kitchen.preparing).toBe(false);
    expect(attempt.res.status, JSON.stringify(attempt.res.json)).toBe(201);
  });

  it("moved lines take their kitchen card along: payment follows the dish (FR-TBL-08)", async () => {
    const floor = async () =>
      ((await waiter.call(tablesRoute, "/api/pos/tables")).json.areas as PosArea[]).flatMap(
        (x) => x.tables,
      );
    const free = (await floor()).filter((t) => t.status === "free");
    expect(free.length).toBeGreaterThanOrEqual(2);
    const open = async (tableId: string, codes: string[]) => {
      const r = await waiter.call(createRoute, "", {
        body: {
          clientId: newId(),
          type: "dine_in",
          tableId,
          guests: 2,
          lines: codes.map((c) => line(c)),
        },
      });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json as OrderView;
    };
    const get = async (o: { id: string }) =>
      (await waiter.call(orderRoute, "", { params: { id: o.id } })).json as OrderView;

    // Table A: fish is cooking, the dessert is ready. Table B: nothing yet.
    const a = await open(free[0]!.id, ["MN01", "DS01"]);
    let card = cardOf(await screen(kitchen), a);
    await post(acceptRoute, card, { estimateMin: 10 });
    card = cardOf(await screen(kitchen), a);
    const dessert = card.lines.find((l) => l.name === item("DS01").name)!;
    await post(lineRoute, card, { lineId: dessert.id, done: true });

    // Move the still-cooking fish to table B, which is free.
    const fish = (await get(a)).lines.find((l) => l.itemId === item("MN01").id)!;
    const moved = await waiter.call(moveLinesRoute, "", {
      params: { id: a.id },
      body: { version: (await get(a)).version, lineIds: [fish.id], tableId: free[1]!.id },
    });
    expect(moved.status, JSON.stringify(moved.json)).toBe(200);
    const b = { id: (await floor()).find((t) => t.id === free[1]!.id)!.currentOrderId! };

    // The fish is still cooking, now for table B; table A only has its dessert left.
    expect((await get(b)).kitchen).toMatchObject({ preparing: true, status: "cooking" });
    expect((await get(a)).kitchen.preparing).toBe(false);
  });

  it("sold out from the kitchen greys the item out on the POS, and undo brings it back", async () => {
    const id = item("DS01").id;
    expect(
      (await kitchen.call(soldOutRoute, "", { body: { itemId: id, soldOut: true } })).status,
    ).toBe(200);
    const menuNow = (await waiter.call(menuRoute, "/api/pos/menu")).json as PosMenu;
    expect(menuNow.items.find((i) => i.id === id)?.soldOut).toBe(true);
    expect((await screen(kitchen)).soldOut).toContainEqual({ itemId: id, name: item("DS01").name });
    await kitchen.call(soldOutRoute, "", { body: { itemId: id, soldOut: false } });
    expect((await screen(kitchen)).soldOut.map((x) => x.itemId)).not.toContain(id);
    const [a] = await q<{ n: number }>(sql`
      select count(*)::int as n from audit_log where entity_id = ${id} and action like 'item.%'`);
    expect(a!.n).toBe(2);
  });

  it("a waiter can't use the kitchen screen (W18)", async () => {
    expect((await waiter.call(kdsRoute, "/api/kds")).status).toBe(403);
    expect(
      (await waiter.call(soldOutRoute, "", { body: { itemId: item("DS01").id, soldOut: true } }))
        .status,
    ).toBe(403);
  });
});
