import { expect, request, type BrowserContext, type Page } from "@playwright/test";

/**
 * Each test is its own client address, as separate terminals on the LAN are:
 * device enrolment is rate-limited per address (docs/plans/POS1.md §1).
 */
export async function ownAddress(context: BrowserContext) {
  const n = () => Math.floor(Math.random() * 250) + 1;
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${n()}.${n()}.${n()}` });
}

/** Console errors and warnings, except the refused requests a test causes on purpose. */
export function watchConsole(page: Page, expectedStatuses: number[] = []): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error" && m.type() !== "warning") return;
    const refused = /status of (\d{3})/.exec(m.text());
    if (refused && expectedStatuses.includes(Number(refused[1]))) return;
    problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

/** Types a PIN once the pad listens (keys typed before hydration are lost). */
export async function typePin(page: Page, pin: string) {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.type(pin);
    await expect(page.getByText(`PIN: ${pin.length} digits entered`)).toBeAttached({
      timeout: 500,
    });
  }).toPass();
}

/**
 * PIN screen → POS (docs/plans/POS1.md): a new browser enrols itself on the
 * first login. Kitchen staff land on the kitchen display instead (M6).
 */
export async function loginWithPin(page: Page, pin: string, landing: RegExp = /\/$/) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Enter your PIN" })).toBeVisible();
  await typePin(page, pin);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(landing);
}

/** Whether apps/realtime answers (`pnpm dev` starts it; CI's E2E job runs the web app alone). */
export const realtimeUp = () =>
  fetch(`${process.env.REALTIME_INTERNAL_URL ?? "http://localhost:4000"}/health`)
    .then((r) => r.ok)
    .catch(() => false);

/**
 * Resolves once the page's Socket.IO connection is open (its CONNECT frame,
 * "40…", came back). Call it before the page loads. A test that fast-forwards
 * the clock waits for this first: jumping past the 20 s connect timeout while
 * the WebSocket is still opening makes the client close it, and the browser
 * logs an error.
 */
export function realtimeConnected(page: Page): Promise<void> {
  return new Promise((resolve) => {
    page.on("websocket", (ws) => {
      ws.on("framereceived", (f) => {
        if (String(f.payload).startsWith("40")) resolve();
      });
    });
  });
}

/**
 * Sends the cart, checks it cleared for the next order (owner request
 * 2026-12-08), and opens the sent order again from Open orders. Returns its number.
 */
export async function sendAndReopen(
  page: Page,
  items: number,
  opts: { finishKitchen?: boolean } = {},
): Promise<number> {
  await page.getByRole("button", { name: `Send to kitchen (${items})` }).click();
  const sent = page.getByTestId("toast");
  await expect(sent).toContainText(/Sent to kitchen\s*Order \d+/);
  const n = Number(/Order (\d+)/.exec((await sent.textContent()) ?? "")![1]);
  // Owner 2026-12-10: only a finished order can be paid, so the kitchen finishes it
  // (unless the test is about the kitchen) before the order is opened again.
  if (opts.finishKitchen ?? true) await kitchenFinishes(page, n);
  await expect(page.getByTestId("total")).toHaveText("Rs. 0.00");
  await page.getByRole("button", { name: /^Open orders/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Search open orders").fill(String(n));
  await dialog.getByRole("button", { name: new RegExp(`Order ${n} · since`) }).click();
  await expect(page.getByText(new RegExp(`^Order ${n} · `))).toBeVisible();
  return n;
}

/**
 * A free table on the open floor dialog, in the first area that has one, and
 * picked at random there so tests running side by side rarely want the same
 * table (they share the dev database). Leaves that area open.
 */
export async function freeTable(page: Page): Promise<{ label: string; area: number }> {
  const floor = page.getByRole("dialog");
  const tabs = floor.getByRole("tab");
  await expect(tabs.first()).toBeVisible();
  const count = await tabs.count();
  for (let area = 0; area < count; area++) {
    await tabs.nth(area).click();
    await expect(tabs.nth(area)).toHaveAttribute("aria-selected", "true");
    const free = floor.getByRole("button", { name: /^Table [^,]+, Free$/ });
    const n = await free.count();
    if (n > 0) {
      const pick = free.nth(Math.floor(Math.random() * n));
      const label = (await pick.getAttribute("aria-label"))!.replace(", Free", "");
      return { label, area };
    }
  }
  throw new Error("No free table on the floor: pay or void the open dine-in orders.");
}

type KdsCardLite = {
  id: string;
  version: number;
  kind: string;
  status: string;
  orderNumber: number;
};
type KdsViewLite = { stations: { id: string }[]; cards: KdsCardLite[] };

/**
 * The kitchen accepts, finishes and serves every card of order `n` on every station
 * (served, so the POS shows no "is ready" alert for it),
 * through the API as the kitchen user (PIN 5555) on a device of its own.
 */
export async function kitchenFinishes(page: Page, n: number) {
  const origin = new URL(page.url()).origin;
  const k = () => Math.floor(Math.random() * 250) + 1;
  const api = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { "x-forwarded-for": `10.${k()}.${k()}.${k()}`, origin },
  });
  try {
    expect((await api.post("/api/devices/enrol", { data: {} })).ok()).toBe(true);
    const login = await api.post("/api/auth/login", { data: { pin: "5555" } });
    expect(login.ok()).toBe(true);
    const csrf = ((await login.json()) as { csrfToken: string }).csrfToken;
    const post = (path: string, data: unknown) =>
      api.post(path, { data, headers: { "x-csrf-token": csrf } });
    const view = async (station?: string) =>
      (await (
        await api.get(`/api/kds${station ? `?station=${station}` : ""}`)
      ).json()) as KdsViewLite;
    for (const { id: station } of (await view()).stations) {
      const mine = (v: KdsViewLite) =>
        v.cards.filter((c) => c.orderNumber === n && (c.kind === "new" || c.kind === "addon"));
      for (const c of mine(await view(station)).filter((c) => c.status === "new"))
        expect(
          (
            await post(`/api/kds/tickets/${c.id}/accept`, { version: c.version, estimateMin: null })
          ).ok(),
        ).toBe(true);
      for (const c of mine(await view(station)).filter((c) => c.status === "cooking"))
        expect((await post(`/api/kds/tickets/${c.id}/finish`, { version: c.version })).ok()).toBe(
          true,
        );
      for (const c of mine(await view(station)).filter((c) => c.status === "ready"))
        expect((await post(`/api/kds/tickets/${c.id}/serve`, { version: c.version })).ok()).toBe(
          true,
        );
    }
    await post("/api/auth/logout", { reason: "manual" });
  } finally {
    await api.dispose();
  }
}
