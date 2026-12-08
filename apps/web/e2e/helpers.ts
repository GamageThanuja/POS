import { expect, type BrowserContext, type Page } from "@playwright/test";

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

/** PIN screen → POS (docs/plans/POS1.md): a new browser enrols itself on the first login. */
export async function loginWithPin(page: Page, pin: string) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Enter your PIN" })).toBeVisible();
  await typePin(page, pin);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/$/);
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
