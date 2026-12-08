import { expect, test, type Page } from "@playwright/test";

/**
 * M2 auth and devices end to end (docs/plans/M2.md §4): pairing (prompt §5.2),
 * W1 PIN login, lockout (NFR-06), idle lock (FR-USR-02), clock in/out (FR-USR-07).
 * Each test pairs its own device, so lockouts and sessions don't leak between tests.
 */

const MANAGER = "2222";

/** Console errors and warnings, except the refused requests a test causes on purpose. */
function watchConsole(page: Page, expectedStatuses: number[] = []): string[] {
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

async function typePin(page: Page, pin: string) {
  await page.keyboard.type(pin);
}

/** Pairs this browser as a new device through the pairing screen. */
async function pairDevice(
  page: Page,
  kind: "Cashier terminal" | "Waiter tablet" = "Cashier terminal",
) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/device$/);
  await page.getByLabel("Device name").fill(`E2E ${kind} ${Date.now()}`);
  await page.getByText(kind, { exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();
  if (kind === "Cashier terminal") {
    await page.getByLabel("Counter").selectOption({ index: 1 });
  }
  await typePin(page, MANAGER);
  await page.getByRole("button", { name: "Approve this device" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Enter your PIN" })).toBeVisible();
}

test("pairs a device with a manager PIN; a waiter's PIN can't approve it", async ({ page }) => {
  const problems = watchConsole(page, [401]);
  await page.goto("/login");
  await expect(page).toHaveURL(/\/device$/);
  await page.getByLabel("Device name").fill(`E2E tablet ${Date.now()}`);
  await page.getByText("Waiter tablet", { exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();

  await typePin(page, "4444");
  await page.getByRole("button", { name: "Approve this device" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Wrong PIN, or not a manager's PIN.",
  );

  await typePin(page, MANAGER);
  await page.getByRole("button", { name: "Approve this device" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText(/Tablet: E2E tablet/)).toBeVisible();
  // A paired device never sees the pairing screen again.
  await page.goto("/device");
  await expect(page).toHaveURL(/\/login$/);
  expect(problems).toEqual([]);
});

test("W1: logs in with a PIN, shows the user, and Lock returns to the PIN screen", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await pairDevice(page);
  await expect(
    page.getByText(/Terminal: Counter \d · (No shift open|Shift open: .+)/),
  ).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Online" })).toBeVisible();

  await typePin(page, "3333");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Welcome, Kasun" })).toBeVisible();
  await expect(page.getByText("Kasun Jayawardena")).toBeVisible();

  await page.getByRole("button", { name: "Lock" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  expect(problems).toEqual([]);
});

test("NFR-06: five wrong PINs lock the PIN pad on this device", async ({ page }) => {
  const problems = watchConsole(page, [401, 423]);
  await pairDevice(page, "Waiter tablet");
  for (let i = 0; i < 4; i++) {
    await typePin(page, "0000");
    await page.keyboard.press("Enter");
    await expect(page.locator("main").getByRole("alert")).toContainText("Wrong PIN");
  }
  await typePin(page, "0000");
  await page.keyboard.press("Enter");
  await expect(page.locator("main").getByRole("alert")).toContainText(
    /Too many wrong PINs\. Try again in [45]:\d\d/,
  );
  await expect(page.getByRole("button", { name: "Log in" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "1", exact: true })).toBeDisabled();
  // Still locked after a reload.
  await page.reload();
  await expect(page.locator("main").getByRole("alert")).toContainText("Too many wrong PINs");
  expect(problems).toEqual([]);
});

test("FR-USR-02: the device locks after 2 minutes without a tap", async ({ page }) => {
  const problems = watchConsole(page);
  await page.clock.install();
  await pairDevice(page, "Waiter tablet");
  await typePin(page, "4444");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Welcome, Nimal" })).toBeVisible();

  // Activity resets the timer and, at most every 30 s, tells the server (review fix 4).
  await page.clock.fastForward("01:30");
  const heartbeat = page.waitForRequest(
    (r) => r.url().endsWith("/api/auth/session") && r.method() === "GET",
  );
  await page.mouse.click(10, 300);
  await heartbeat;
  await page.clock.fastForward("01:00");
  await expect(page).toHaveURL(/\/$/);

  await page.clock.fastForward("01:05");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Enter your PIN" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("FR-USR-07: clock in and clock out with a PIN on the login screen", async ({ page }) => {
  const problems = watchConsole(page, [409]);
  await pairDevice(page);
  const message = page.locator("p[role=status], p[role=alert]").last();

  // Start from clocked out, whatever an earlier run left behind.
  await typePin(page, "4545");
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(message).toContainText(/clocked out at|is not clocked in/);

  await typePin(page, "4545");
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(message).toContainText(/Tharindu Rathnayake clocked in at \d\d:\d\d/);

  await typePin(page, "4545");
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(message).toContainText("already clocked in since");

  await typePin(page, "4545");
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(message).toContainText(/clocked out at \d\d:\d\d/);
  // Clocking doesn't log anyone in.
  await expect(page).toHaveURL(/\/login$/);
  expect(problems).toEqual([]);
});
