import { expect, test } from "@playwright/test";
import { freeTable, loginWithPin, ownAddress, sendAndReopen, watchConsole } from "./helpers";

/**
 * M6 kitchen display (docs/plans/M6.md; URS §7, W9): a waiter sends, the
 * kitchen accepts with an estimate, ticks the item and serves it, and the
 * waiter sees each step on the order.
 */
test("waiter sends, the kitchen accepts, cooks and serves; the waiter sees it (FR-KIT-13)", async ({
  browser,
}) => {
  const waiterCtx = await browser.newContext();
  const kitchenCtx = await browser.newContext();
  await ownAddress(waiterCtx);
  await ownAddress(kitchenCtx);
  const waiter = await waiterCtx.newPage();
  const kitchen = await kitchenCtx.newPage();
  const problems = watchConsole(kitchen);
  await loginWithPin(waiter, "4444");
  await loginWithPin(kitchen, "5555", /\/kds$/);
  await expect(kitchen.getByRole("button", { name: "Stall: Food stall" })).toBeVisible();

  await waiter.getByRole("button", { name: "Mains", exact: true }).click();
  await waiter
    .getByRole("region", { name: "Menu" })
    .getByRole("button", { name: /^Fish & Chips/ })
    .click();
  const n = await sendAndReopen(waiter, 1, { finishKitchen: false });
  await expect(waiter.getByTestId("kitchen-status")).toHaveText("Food stall: Waiting for kitchen");

  // Three columns, left to right: New orders → Cooking → Ready (owner 2026-12-10).
  const column = (name: string) => kitchen.getByRole("region", { name });
  const cardName = `Takeaway · Order ${n}, order ${n}`;
  const card = kitchen.getByRole("article", { name: cardName });
  await expect(column("New orders").getByRole("article", { name: cardName })).toBeVisible({
    timeout: 15_000,
  });
  await card.getByRole("button", { name: "15 min" }).click();
  await card.getByRole("button", { name: "Accept" }).click();
  await expect(column("Cooking").getByRole("article", { name: cardName })).toBeVisible();
  await expect(card.getByText(/^Ready by \d\d:\d\d/)).toBeVisible();

  await card.getByRole("button", { name: "Finish" }).click();
  await expect(column("Ready").getByRole("article", { name: cardName })).toBeVisible();
  await card.getByRole("button", { name: "Served" }).click();
  await expect(card).toBeHidden();
  await kitchen.getByRole("button", { name: /^Completed/ }).click();
  await expect(card.getByRole("button", { name: "Recall" })).toBeVisible();

  // The waiter's open orders show it served (realtime, or the 15-second poll).
  await waiter.getByRole("button", { name: /^Open orders/ }).click();
  const dialog = waiter.getByRole("dialog");
  await dialog.getByLabel("Search open orders").fill(String(n));
  await expect(
    dialog.getByRole("button", { name: new RegExp(`Order ${n} · since .*Served`) }),
  ).toBeVisible({ timeout: 20_000 });
  expect(problems).toEqual([]);
  await waiterCtx.close();
  await kitchenCtx.close();
});

test("a finished dine-in order: Ready on the floor plan and a toast on the POS until served (owner 2026-12-10)", async ({
  browser,
}) => {
  const waiterCtx = await browser.newContext();
  const kitchenCtx = await browser.newContext();
  await ownAddress(waiterCtx);
  await ownAddress(kitchenCtx);
  const waiter = await waiterCtx.newPage();
  const kitchen = await kitchenCtx.newPage();
  await loginWithPin(waiter, "4444");
  await loginWithPin(kitchen, "5555", /\/kds$/);

  await waiter.getByRole("button", { name: "Floor plan" }).click();
  const { label: table, area } = await freeTable(waiter);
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
  const n = await sendAndReopen(waiter, 1, { finishKitchen: false });
  const name = table.replace(/^Table /, "");

  const cardName = `Table ${name}, order ${n}`;
  const card = kitchen.getByRole("article", { name: cardName });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole("button", { name: "Accept" }).click();
  await card.getByRole("button", { name: "Finish" }).click();
  await expect(
    kitchen.getByRole("region", { name: "Ready" }).getByRole("article", { name: cardName }),
  ).toBeVisible();

  // The POS says so (realtime, or the 15-second poll) and the floor plan shows it.
  const toast = waiter.getByTestId("ready-toast");
  // Other tables may be waiting too; then one toast names them all.
  await expect(toast).toContainText(/is ready|are ready/, { timeout: 20_000 });
  await expect(toast).toContainText(name);
  await waiter.getByRole("button", { name: "Floor plan" }).click();
  await waiter.getByRole("dialog").getByRole("tab").nth(area).click();
  await expect(
    waiter.getByRole("button", { name: new RegExp(`^${table}, (Occupied|This order), Ready`) }),
  ).toBeVisible();
  await waiter.keyboard.press("Escape");

  await card.getByRole("button", { name: "Served" }).click();
  await expect(toast).toBeHidden({ timeout: 20_000 });
  await waiter.getByRole("button", { name: "Floor plan" }).click();
  await waiter.getByRole("dialog").getByRole("tab").nth(area).click();
  await expect(
    waiter.getByRole("button", { name: new RegExp(`^${table}, (Occupied|This order), Served`) }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await waiterCtx.close();
  await kitchenCtx.close();
});
