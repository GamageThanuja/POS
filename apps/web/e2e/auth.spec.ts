import { expect, test } from "@playwright/test";
import {
  loginWithPin,
  ownAddress,
  realtimeConnected,
  realtimeUp,
  typePin,
  watchConsole,
} from "./helpers";

/**
 * PIN login end to end (docs/plans/POS1.md; FR-USR-01, -02, NFR-06): the PIN
 * screen is the only start-up step: no pairing, no clock in. Each test runs in
 * a fresh browser context, so it enrols its own device and lockouts don't leak.
 */

test.beforeEach(async ({ context }) => ownAddress(context));

test("W1: a PIN goes straight to the POS and shows who is logged in; Log out returns to the PIN", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Enter your PIN" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Clock/ })).toHaveCount(0);

  await loginWithPin(page, "3333");
  // The header names the user only, not the role.
  await expect(
    page.locator("header").getByText("Kasun Jayawardena", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("header").getByText(/Cashier/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send to kitchen" })).toBeVisible();

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Enter your PIN" })).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  expect(problems).toEqual([]);
});

test("roles come from the PIN: a waiter can send but not pay, a manager can pay", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await loginWithPin(page, "4444");
  await expect(page.locator("header").getByText("Nimal Silva", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Log out" }).click();

  await expect(page).toHaveURL(/\/login$/);
  await typePin(page, "2222");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.locator("header").getByText("Kamal Perera", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test("NFR-06: five wrong PINs lock the PIN pad on this device", async ({ page }) => {
  const problems = watchConsole(page, [401, 423]);
  await page.goto("/login");
  for (let i = 0; i < 4; i++) {
    await page.keyboard.type("0000");
    await page.keyboard.press("Enter");
    await expect(page.locator("main").getByRole("alert")).toContainText("Wrong PIN");
  }
  await page.keyboard.type("0000");
  await page.keyboard.press("Enter");
  await expect(page.locator("main").getByRole("alert")).toContainText(
    /Too many wrong PINs\. Try again in [45]:\d\d/,
  );
  await expect(page.getByRole("button", { name: "Log in" })).toBeDisabled();
  // Still locked after a reload.
  await page.reload();
  await expect(page.locator("main").getByRole("alert")).toContainText("Too many wrong PINs");
  expect(problems).toEqual([]);
});

test("FR-USR-02: the POS locks after 15 minutes without a tap (owner 2026-12-11)", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.clock.install();
  const live = realtimeConnected(page);
  await loginWithPin(page, "4545");
  await expect(page.getByText("Tharindu Rathnayake")).toBeVisible();
  if (await realtimeUp()) await live;

  // Activity resets the timer and, at most every 30 s, tells the server (M2 review fix 4).
  await page.clock.fastForward("14:00");
  const heartbeat = page.waitForRequest(
    (r) => r.url().endsWith("/api/auth/session") && r.method() === "GET",
  );
  await page.mouse.click(5, 400);
  await heartbeat;
  await page.clock.fastForward("14:00");
  await expect(page).toHaveURL(/\/$/);

  await page.clock.fastForward("01:05");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Enter your PIN" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("the kitchen monitor never locks for kitchen staff (owner 2026-12-11)", async ({ page }) => {
  const problems = watchConsole(page);
  await page.clock.install();
  await loginWithPin(page, "5555", /\/kds$/);
  await page.clock.fastForward("30:00");
  await page.clock.fastForward("30:00");
  await expect(page).toHaveURL(/\/kds$/);
  expect(await page.request.get("/api/auth/session").then((r) => r.status())).toBe(200);
  expect(problems).toEqual([]);
});
