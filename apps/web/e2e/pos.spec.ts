import { expect, test, type Page } from "@playwright/test";
import { freeTable, loginWithPin, ownAddress, sendAndReopen, watchConsole } from "./helpers";

/**
 * POS1 end to end (docs/plans/POS1.md §2, W5, W11): PIN → order → payment →
 * receipt, as a cashier would do it at the counter.
 */

const menu = (page: Page) => page.getByRole("region", { name: "Menu" });
const order = (page: Page) => page.getByRole("region", { name: "Order" });

async function tapItem(page: Page, name: string) {
  await menu(page)
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
}

test.beforeEach(async ({ context }) => ownAddress(context));

test("takeaway: tap items, add a kitchen note, pay cash with change, see the receipt", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await loginWithPin(page, "3333");

  await page.getByRole("button", { name: "Mains", exact: true }).click();
  await tapItem(page, "Fish & Chips");
  await page.getByRole("button", { name: "Desserts", exact: true }).click();
  await tapItem(page, "Watalappan");
  await tapItem(page, "Watalappan");
  await expect(order(page).getByText("2 × Watalappan")).toBeVisible();
  // 1,900 + 1,300 = 3,200; takeaway has no service charge; VAT 18% = 576.
  await expect(page.getByTestId("total")).toHaveText("Rs. 3,776.00");

  // The note icon opens quick notes plus free text.
  await order(page).getByRole("button", { name: "Note for Fish & Chips" }).click();
  const note = page.getByRole("dialog");
  await note.getByRole("button", { name: "Spicy", exact: true }).click();
  await note.getByRole("button", { name: "No onion" }).click();
  await note.getByLabel("Other note").fill("extra lemon");
  await note.getByRole("button", { name: "Save note" }).click();
  await expect(order(page).getByText("Spicy, No onion, extra lemon")).toBeVisible();

  // A new order can only be sent; Pay opens once it is sent and picked up again.
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toBeDisabled();
  const n = await sendAndReopen(page, 3);
  await expect(order(page).getByText("Spicy, No onion, extra lemon")).toBeVisible();

  // Takeaway needs no name: it goes by its order number.
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: new RegExp(`^Payment · Takeaway · Order ${n}\\b`) }),
  ).toBeVisible();
  await page.getByRole("button", { name: "+5,000" }).click();
  await expect(page.getByTestId("change")).toHaveText("1,224.00");
  await page.getByRole("button", { name: "Complete payment" }).click();

  await expect(page.getByRole("heading", { name: /^Paid · Bill [A-Z]+-\d{6}$/ })).toBeVisible();
  await expect(page.getByText("Rs. 1,224.00")).toBeVisible();
  await page.getByRole("button", { name: "New order" }).click();
  await expect(page.getByTestId("total")).toHaveText("Rs. 0.00");
  expect(problems).toEqual([]);
});

test("dine-in: add-ons, send to the kitchen, add a round, then pay by card and cash", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await loginWithPin(page, "2222");

  await page.getByRole("radio", { name: "Dine-in" }).click();
  const { label: tableName } = await freeTable(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: `${tableName}, Free` })
    .click();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByTestId("order-title")).toHaveText(tableName);

  await page.getByRole("button", { name: "Rice & Kottu", exact: true }).click();
  await tapItem(page, "Chicken Kottu");
  const addons = page.getByRole("dialog");
  await expect(addons.getByRole("button", { name: /^Add/ })).toBeDisabled();
  await addons.getByRole("button", { name: /^Large/ }).click();
  await addons.getByRole("button", { name: /^Cheese/ }).click();
  await addons.getByRole("button", { name: "Add · 1,700.00" }).click();
  await expect(order(page).getByText("+ Large · + Cheese")).toBeVisible();

  await sendAndReopen(page, 1);
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();

  // Another stall on the same bill (owner 2026-12-10): pick it in the header.
  await page.getByRole("button", { name: /^Stall: / }).click();
  await page.getByRole("option", { name: "Juice bar" }).click();
  await expect(page.getByRole("button", { name: "Stall: Juice bar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mains", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Drinks", exact: true }).click();
  await tapItem(page, "King Coconut");
  await sendAndReopen(page, 1);
  await expect(order(page).getByText("Round 2 · sent")).toBeVisible();
  // 1,700 + 300 = 2,000; SC 10% = 200; VAT 18% × 2,200 = 396; total 2,596.
  await expect(page.getByTestId("total")).toHaveText("Rs. 2,596.00");

  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.getByRole("radio", { name: "Card" }).click();
  await page.getByLabel("Amount").fill("1000");
  await page.getByLabel("Card · last 4 digits").fill("4242");
  await page.getByRole("button", { name: "Add another payment" }).click();
  await page.getByRole("radio", { name: "Cash" }).click();
  await page.getByRole("button", { name: "+2,000" }).click();
  await expect(page.getByTestId("change")).toHaveText("404.00");
  await page.getByRole("button", { name: "Complete payment" }).click();
  await expect(page.getByRole("heading", { name: /^Paid · Bill/ })).toBeVisible();
  await expect(page.locator(".print-area").getByText("Card ···· 4242")).toBeVisible();
  await page.getByRole("button", { name: "New order" }).click();

  // The table is free again.
  await page.getByRole("button", { name: "Floor plan" }).click();
  const tabs = page.getByRole("dialog").getByRole("tab");
  await expect(async () => {
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      if ((await page.getByRole("button", { name: `${tableName}, Free` }).count()) > 0) return;
    }
    throw new Error(`${tableName} is not free yet`);
  }).toPass();
  expect(problems).toEqual([]);
});

test("a waiter's void needs a manager PIN (W6)", async ({ page }) => {
  const problems = watchConsole(page, [403]);
  await loginWithPin(page, "4444");
  await page.getByRole("button", { name: "Soups", exact: true }).click();
  await tapItem(page, "Crab Soup");
  await sendAndReopen(page, 1);
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();

  await order(page).getByRole("button", { name: "Void Crab Soup" }).click();
  await page.getByLabel("Customer changed mind").check();
  await page.getByRole("button", { name: "No, not made" }).click();
  await page.getByRole("button", { name: "Void", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Manager approval needed" })).toBeVisible();
  const pad = page.getByRole("group", { name: "Manager PIN keypad" });
  for (const d of "2222") await pad.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  // Voiding the only item closes the empty order and the cart starts fresh (owner 2026-12-09).
  await expect(page.getByTestId("toast")).toContainText(/Order voided\s*Order \d+/);
  await expect(order(page).getByText("Crab Soup")).toHaveCount(0);
  await expect(page.getByTestId("order-title")).not.toContainText(/Order \d+/);
  await expect(page.getByTestId("total")).toHaveText("Rs. 0.00");
  expect(problems).toEqual([]);
});

test("combo, open item and a bill discount within the cashier's limit (FR-ORD-05, -23, FR-PRM-03)", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await loginWithPin(page, "3333");

  await page.getByRole("button", { name: "Combos", exact: true }).click();
  await tapItem(page, "Rice & Curry Lunch Combo");
  const combo = page.getByRole("dialog");
  await combo.getByRole("button", { name: /^Rice & Curry \(Fish\)/ }).click();
  await combo.getByRole("button", { name: /^Coca-Cola/ }).click();
  await combo.getByRole("button", { name: "Add · 2,100.00" }).click();
  await expect(order(page).getByText("+ Rice & Curry (Fish) · + Coca-Cola 330ml")).toBeVisible();

  await page.getByRole("button", { name: "Open item" }).click();
  const open = page.getByRole("dialog");
  await open.getByLabel("Name").fill("Corkage");
  await open.getByLabel("Price (Rs.)").fill("500");
  await open.getByRole("button", { name: "No ticket" }).click();
  await open.getByRole("button", { name: "Add · 500.00" }).click();

  await sendAndReopen(page, 2);
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();
  await expect(order(page).getByText("· Coca-Cola 330ml")).toBeVisible();

  // A line discount strikes the line's price and shows the price after it.
  await order(page)
    .getByRole("button", { name: /^1 × Corkage/ })
    .click();
  await order(page).getByRole("button", { name: "Discount", exact: true }).click();
  await page.getByRole("button", { name: "10%" }).click();
  await page.getByRole("button", { name: "Regular customer" }).click();
  await page.getByRole("button", { name: "Apply discount" }).click();
  await expect(order(page).getByLabel("was 500.00")).toBeVisible();
  await expect(order(page).getByText("450.00", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /^Bill discount/ }).click();
  await page.getByRole("button", { name: "10%" }).click();
  await page.getByRole("button", { name: "Regular customer" }).click();
  await page.getByRole("button", { name: "Apply discount" }).click();
  // 2,100 + 500 − 50 = 2,550; −255 = 2,295; VAT 18% = 413.10; no rounding (owner 2026-12-09).
  await expect(page.getByTestId("total")).toHaveText("Rs. 2,708.10");
  await expect(order(page).getByText("Rounding")).toHaveCount(0);

  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.getByRole("button", { name: "Exact" }).click();
  await page.getByRole("button", { name: "Complete payment" }).click();
  await expect(page.getByRole("heading", { name: /^Paid · Bill/ })).toBeVisible();
  await expect(page.locator(".print-area").getByText("Rice & Curry Lunch Combo")).toBeVisible();
  expect(problems).toEqual([]);
});

test("split by items and pay each part on its own (FR-BIL-02)", async ({ page }) => {
  const problems = watchConsole(page);
  await loginWithPin(page, "3333");
  await page.getByRole("button", { name: "Mains", exact: true }).click();
  await tapItem(page, "Fish & Chips");
  await page.getByRole("button", { name: "Desserts", exact: true }).click();
  await tapItem(page, "Watalappan");
  await tapItem(page, "Watalappan");
  await sendAndReopen(page, 3);
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /^Split bill/ }).click();
  await page.getByRole("button", { name: "Watalappan to part 2" }).click();
  await page.getByRole("button", { name: "Split into 2" }).click();
  const parts = page.getByRole("region", { name: "Split bill" });
  // Part 1: 1,900 + 650 + VAT = 3,009.00; part 2: 650 + VAT = 767.00.
  await expect(parts.getByText("Part 1 · Rs. 3,009.00")).toBeVisible();
  await expect(parts.getByText("Part 2 · Rs. 767.00")).toBeVisible();

  await parts.getByRole("button", { name: "Pay part 2" }).click();
  await page.getByRole("button", { name: "Exact" }).click();
  await page.getByRole("button", { name: "Complete payment" }).click();
  await expect(page.getByRole("heading", { name: /^Paid · Bill/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to order" }).click();
  await expect(parts.getByText(/^Paid · [A-Z]+-\d{6}$/)).toBeVisible();

  await parts.getByRole("button", { name: "Pay part 1" }).click();
  await page.getByRole("button", { name: "Exact" }).click();
  await page.getByRole("button", { name: "Complete payment" }).click();
  await expect(page.getByRole("heading", { name: /^Paid · Bill/ })).toBeVisible();
  await page.getByRole("button", { name: "New order" }).click();
  await expect(page.getByTestId("total")).toHaveText("Rs. 0.00");
  expect(problems).toEqual([]);
});

test("floor plan: seat a free table, send, then transfer the order to another table (FR-TBL-06, -07)", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await loginWithPin(page, "2222");

  await page.getByRole("button", { name: "Floor plan" }).click();
  const floor = page.getByRole("dialog");
  const { label: from } = await freeTable(page);
  await floor.getByRole("button", { name: `${from}, Free` }).click();
  await floor.getByRole("button", { name: "2", exact: true }).click();
  await expect(page.getByTestId("order-title")).toHaveText(from);

  await page.getByRole("button", { name: "Mains", exact: true }).click();
  await tapItem(page, "Fish & Chips");
  await sendAndReopen(page, 1);
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /^Transfer table/ }).click();
  await expect(page.getByRole("heading", { name: `Transfer ${from} to…` })).toBeVisible();
  const { label: to, area: toArea } = await freeTable(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: `${to}, Free` })
    .click();
  await expect(page.getByTestId("order-title")).toHaveText(to);

  // The old table is free again, the new one shows the order's total.
  await page.getByRole("button", { name: "Floor plan" }).click();
  const tabs = page.getByRole("dialog").getByRole("tab");
  // Every area until the old table shows free (it may sit in another area).
  await expect(async () => {
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      if ((await page.getByRole("button", { name: `${from}, Free` }).count()) > 0) return;
    }
    throw new Error(`${from} is not free yet`);
  }).toPass();
  await tabs.nth(toArea).click();
  await expect(
    page.getByRole("button", { name: new RegExp(`^${to}, Occupied, (?:\\w+, )?Rs\\. `) }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // Pay, which frees the table for the next run.
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.getByRole("button", { name: "Exact" }).click();
  await page.getByRole("button", { name: "Complete payment" }).click();
  await expect(page.getByRole("heading", { name: /^Paid · Bill/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a cashier returns part of a paid bill with a manager PIN and gets a refund slip (RET1)", async ({
  page,
}) => {
  const problems = watchConsole(page, [403]);
  await loginWithPin(page, "3333");
  await page.getByRole("button", { name: "Desserts", exact: true }).click();
  await tapItem(page, "Watalappan");
  await tapItem(page, "Watalappan");
  await sendAndReopen(page, 2);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.getByRole("button", { name: "+5,000" }).click();
  await page.getByRole("button", { name: "Complete payment" }).click();
  const paid = page.getByRole("heading", { name: /^Paid · Bill [A-Z]+-\d{6}$/ });
  const billNumber = (await paid.textContent())!.replace("Paid · Bill ", "");
  await page.getByRole("button", { name: "New order" }).click();

  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: /^Return a bill/ }).click();
  await page.getByLabel("Find a bill").fill(billNumber);
  await page.getByRole("button", { name: new RegExp(`^${billNumber}`) }).click();
  await page.getByRole("button", { name: "One more Watalappan" }).click();
  await page.getByLabel("Quality complaint").check();
  // One of two: 650.00 + VAT 18% = 767.00, back in cash (the bill was paid in cash).
  await page.getByRole("button", { name: "Return Rs. 767.00" }).click();
  await expect(page.getByRole("heading", { name: "Manager approval needed" })).toBeVisible();
  const pad = page.getByRole("group", { name: "Manager PIN keypad" });
  for (const d of "2222") await pad.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Approve return" }).click();

  await expect(page.getByRole("heading", { name: `Returned · Bill ${billNumber}` })).toBeVisible();
  const slip = page.locator(".print-area");
  await expect(slip.getByText("*** REFUND ***")).toBeVisible();
  await expect(slip.getByText("Approved: Kamal Perera")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("toast")).toContainText(`Refunded Rs. 767.00Bill ${billNumber}`);
  expect(problems).toEqual([]);
});
