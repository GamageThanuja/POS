import { expect, test } from "@playwright/test";
import { loginWithPin, ownAddress, realtimeUp } from "./helpers";

/**
 * FR-TBL-05: a table change shows on every device within 2 seconds, pushed
 * by apps/realtime (pg_notify → Socket.IO), not by the 15-second poll.
 * Needs the realtime service (`pnpm dev` starts it) and REALTIME_PUBLIC_URL;
 * skipped where only the web app runs (CI's E2E job).
 */

test("another device's floor plan shows a seated table within 2 seconds (FR-TBL-05)", async ({
  browser,
}) => {
  test.skip(!(await realtimeUp()), "apps/realtime is not running");
  const waiterCtx = await browser.newContext();
  const watcherCtx = await browser.newContext();
  await ownAddress(waiterCtx);
  await ownAddress(watcherCtx);
  const waiter = await waiterCtx.newPage();
  const watcher = await watcherCtx.newPage();
  await loginWithPin(waiter, "2222");
  await loginWithPin(watcher, "3333");

  await watcher.getByRole("button", { name: "Floor plan" }).click();
  await watcher
    .getByRole("dialog")
    .getByRole("tab", { name: /^Terrace/ })
    .click();

  await waiter.getByRole("button", { name: "Floor plan" }).click();
  await waiter
    .getByRole("dialog")
    .getByRole("tab", { name: /^Terrace/ })
    .click();
  const free = waiter
    .getByRole("dialog")
    .getByRole("button", { name: /, Free$/ })
    .last();
  const table = (await free.getAttribute("aria-label"))!.replace(", Free", "");
  await expect(watcher.getByRole("button", { name: `${table}, Free` })).toBeVisible();
  await free.click();
  await waiter.getByRole("button", { name: "Skip" }).click();
  await waiter.getByRole("button", { name: "Mains", exact: true }).click();
  await waiter
    .getByRole("region", { name: "Menu" })
    .getByRole("button", { name: /^Fish & Chips/ })
    .click();
  await waiter.getByRole("button", { name: "Send to kitchen (1)" }).click();
  await expect(waiter.getByText("Round 1 · sent")).toBeVisible();

  await expect(
    watcher.getByRole("button", { name: new RegExp(`^${table}, Occupied`) }),
  ).toBeVisible({
    timeout: 2_000,
  });
  // Pay, which frees the table for the next run.
  await waiter.getByRole("button", { name: "Pay", exact: true }).click();
  await waiter.getByRole("button", { name: "Exact" }).click();
  await waiter.getByRole("button", { name: "Complete payment" }).click();
  await expect(waiter.getByRole("heading", { name: /^Paid · Bill/ })).toBeVisible();
  await expect(watcher.getByRole("button", { name: `${table}, Free` })).toBeVisible({
    timeout: 2_000,
  });
  await waiterCtx.close();
  await watcherCtx.close();
});
