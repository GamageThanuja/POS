import { expect, test } from "@playwright/test";
import { freeTable, loginWithPin, ownAddress, realtimeUp, sendAndReopen } from "./helpers";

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

  await waiter.getByRole("button", { name: "Floor plan" }).click();
  const { label: table, area } = await freeTable(waiter);
  await watcher.getByRole("button", { name: "Floor plan" }).click();
  await watcher.getByRole("dialog").getByRole("tab").nth(area).click();
  await expect(watcher.getByRole("button", { name: `${table}, Free` })).toBeVisible();
  await waiter
    .getByRole("dialog")
    .getByRole("button", { name: `${table}, Free` })
    .click();
  await waiter.getByRole("button", { name: "Skip" }).click();
  await waiter.getByRole("button", { name: "Mains", exact: true }).click();
  await waiter
    .getByRole("region", { name: "Menu" })
    .getByRole("button", { name: /^Fish & Chips/ })
    .click();
  // The watcher sees it while the waiter's cart clears for the next order.
  await sendAndReopen(waiter, 1);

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
