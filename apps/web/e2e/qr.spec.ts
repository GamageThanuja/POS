import { devices, expect, test, type APIRequestContext } from "@playwright/test";
import { loginWithPin, ownAddress, watchConsole } from "./helpers";

/**
 * P2-QR end to end (docs/plans/P2-QR.md §6; owner flow 2026-12-11): the owner turns
 * QR ordering on in the back office, a guest at a free table orders from the QR on
 * a phone, the POS alerts the waiter, who checks the table and accepts the order:
 * it opens the table and goes to the kitchen. The guest follows it and calls the
 * waiter; the call alert on the POS is accepted.
 *
 * Under `pnpm dev` the guest app runs on its own port; behind Caddy it is /g on
 * the same origin. E2E_GUEST_URL overrides the guest base.
 */
const external = process.env.E2E_BASE_URL;
/** Mutations must name the POS origin (route() same-origin guard). */
const ORIGIN = external ?? `http://localhost:${process.env.PORT ?? 3000}`;
const GUEST_BASE =
  process.env.E2E_GUEST_URL ?? (external ? `${external}/g` : "http://localhost:3001/g");

async function csrfOf(api: APIRequestContext, path: string): Promise<string> {
  const r = await api.get(path);
  expect(r.ok()).toBe(true);
  return ((await r.json()) as { csrfToken: string }).csrfToken;
}

test("a guest at a free table orders from the QR, the waiter accepts, the guest follows it", async ({
  browser,
}) => {
  // ── Back office: QR ordering on ──────────────────────────────────────────
  const office = await browser.newContext();
  await ownAddress(office);
  const admin = await office.newPage();
  const adminProblems = watchConsole(admin);
  await admin.goto("/admin");
  await expect(admin).toHaveURL(/\/admin\/login$/);
  await admin.getByLabel("Email").fill("owner@beachpark.test");
  await admin.getByLabel("Password").fill("owner-dev-pass");
  await admin.getByRole("button", { name: "Log in" }).click();
  await expect(admin).toHaveURL(/\/admin\/qr$/);
  await expect(admin.getByRole("heading", { name: "Floor plan & QR" })).toBeVisible();
  await expect(admin.getByRole("img", { name: /QR code for table/ }).first()).toBeVisible();
  const boCsrf = await csrfOf(admin.request, "/api/admin/auth/session");
  const before = (await (await admin.request.get("/api/admin/qr")).json()) as {
    qrOrdering: boolean;
    approveEveryRound: boolean;
    tables: { id: string; url: string }[];
  };
  const setQr = (qrOrdering: boolean, approveEveryRound: boolean) =>
    admin.request.post("/api/admin/qr", {
      headers: { origin: ORIGIN, "x-csrf-token": boCsrf },
      data: { qrOrdering, approveEveryRound },
    });

  // ── A free table, its QR on ─────────────────────────────────────────────
  const floor = await browser.newContext();
  await ownAddress(floor);
  const waiter = await floor.newPage();
  const waiterProblems = watchConsole(waiter);
  await loginWithPin(waiter, "4444");
  const posCsrf = await csrfOf(waiter.request, "/api/auth/session");
  const menu = (await (await waiter.request.get("/api/pos/menu")).json()) as {
    items: { id: string; name: string; code: string; soldOut: boolean; addonGroupIds: string[] }[];
  };
  const dish = menu.items.find((i) => !i.soldOut && i.addonGroupIds.length === 0)!;
  const tables = (await (await waiter.request.get("/api/pos/tables")).json()) as {
    areas: { tables: { id: string; name: string; status: string }[] }[];
  };
  const free = tables.areas.flatMap((a) => a.tables).filter((t) => t.status === "free");
  const table = free[Math.floor(Math.random() * free.length)]!;
  expect(
    (
      await admin.request.post(`/api/admin/qr/tables/${table.id}`, {
        headers: { origin: ORIGIN, "x-csrf-token": boCsrf },
        data: { qrEnabled: true },
      })
    ).ok(),
  ).toBe(true);
  expect((await setQr(true, true)).ok()).toBe(true);
  const token = before.tables.find((t) => t.id === table.id)!.url.split("/t/")[1]!;
  let orderId: string | null = null;

  try {
    // ── Guest's phone: order from the free table ──────────────────────────
    const phone = await browser.newContext({ ...devices["Pixel 7"] });
    await ownAddress(phone);
    const guest = await phone.newPage();
    const guestProblems = watchConsole(guest);
    await guest.goto(`${GUEST_BASE}/t/${token}`);
    await expect(guest.getByRole("heading", { name: `Table ${table.name}` })).toBeVisible();
    await guest.getByRole("textbox", { name: "Search the menu" }).fill(dish.name);
    await guest.getByRole("button", { name: `Add ${dish.name}` }).click();
    await guest.getByRole("button", { name: `One more ${dish.name}` }).click();
    await expect(guest.getByRole("button", { name: "Cart, 2 items" })).toBeVisible();
    await guest.getByRole("button", { name: "Cart, 2 items" }).click();
    await guest
      .getByRole("dialog", { name: "Your cart" })
      .getByRole("button", { name: "Send order" })
      .click();
    const sentToast = guest.getByRole("status").filter({ hasText: "Order sent!" });
    await expect(sentToast).toBeVisible();
    await expect(sentToast).toBeHidden({ timeout: 4_000 }); // fades after 2 s
    await expect(guest.getByText("Waiting for a waiter to confirm")).toBeVisible();

    // ── The POS alerts; the waiter checks the table and accepts ───────────
    await waiter.reload();
    const alert = waiter.getByTestId("qr-order-alert");
    await expect(alert).toContainText(`Table ${table.name}`, { timeout: 15_000 });
    await expect(waiter.getByTestId("qr-inbox")).toHaveText(/QR \(1\)/);
    await alert.click();
    const card = waiter.getByRole("article", { name: `QR order for table ${table.name}` });
    await expect(card).toContainText(dish.name);
    await expect(card).toContainText("table not open yet");
    await card.getByRole("button", { name: "Accept and send" }).click();
    await expect(card).toBeHidden();
    await waiter.keyboard.press("Escape");
    const seated = (await (await waiter.request.get("/api/pos/tables")).json()) as {
      areas: { tables: { id: string; status: string; orderId?: string | null }[] }[];
    };
    const now = seated.areas.flatMap((a) => a.tables).find((t) => t.id === table.id)!;
    expect(now.status).not.toBe("free");

    // ── Guest follows the order and calls the waiter ──────────────────────
    await expect(guest.getByText("Sent to the kitchen")).toBeVisible({ timeout: 15_000 });
    const mine = guest.getByRole("region", { name: "Your table's order" });
    await expect(mine).toContainText(dish.name);
    await expect(mine).toContainText("2×");
    await guest.getByRole("button", { name: "Call waiter" }).click();
    await expect(guest.getByRole("button", { name: "Waiter called" })).toBeDisabled();

    // The call alert on the POS, accepted there.
    const call = waiter.getByTestId("call-alert").filter({ hasText: `Table ${table.name}` });
    await expect(call).toContainText("calls a waiter", { timeout: 15_000 });
    await call.getByRole("button", { name: "Accept" }).click();
    await expect(call).toBeHidden();
    await expect(guest.getByRole("button", { name: "Call waiter" })).toBeEnabled({
      timeout: 15_000,
    });

    expect(guestProblems).toEqual([]);
    await phone.close();
  } finally {
    // Put the settings back and free the table: void its order with a manager PIN.
    await setQr(before.qrOrdering, before.approveEveryRound);
    const open = (await (await waiter.request.get("/api/orders")).json()) as {
      orders: { id: string; tableId?: string | null; label: string }[];
    };
    orderId = open.orders.find((o) => o.label === `Table ${table.name}`)?.id ?? null;
    if (orderId) {
      const o = (await (await waiter.request.get(`/api/orders/${orderId}`)).json()) as {
        version: number;
      };
      const payload = { orderId, reason: "Other", made: false };
      const grant = await waiter.request.post("/api/approvals", {
        headers: { origin: ORIGIN, "x-csrf-token": posCsrf },
        data: {
          permission: "order.void_order",
          subjectType: "order",
          subjectId: orderId,
          payload,
          context: {},
          reasonCode: "Other",
          pin: "2222",
        },
      });
      const approvalToken = ((await grant.json()) as { approvalToken: string }).approvalToken;
      await waiter.request.post(`/api/orders/${orderId}/void`, {
        headers: { origin: ORIGIN, "x-csrf-token": posCsrf, "x-approval-token": approvalToken },
        data: { version: o.version, reason: "Other", made: false },
      });
    }
  }
  expect(orderId).not.toBeNull();
  expect(adminProblems).toEqual([]);
  expect(waiterProblems).toEqual([]);
  await office.close();
  await floor.close();
});
