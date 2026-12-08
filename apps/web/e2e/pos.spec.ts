import { expect, test, type Page } from "@playwright/test";
import { loginWithPin, watchConsole, ownAddress } from "./helpers";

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

/**
 * The first free table on the floor dialog, in any area (runs share the dev
 * database, so no one area is sure to have a free table). Leaves its area open.
 */
async function freeTable(page: Page): Promise<{ label: string; area: number }> {
  const floor = page.getByRole("dialog");
  const tabs = floor.getByRole("tab");
  await expect(tabs.first()).toBeVisible();
  const count = await tabs.count();
  for (let area = 0; area < count; area++) {
    await tabs.nth(area).click();
    await expect(tabs.nth(area)).toHaveAttribute("aria-selected", "true");
    const free = floor.getByRole("button", { name: /^Table [^,]+, Free$/ });
    if ((await free.count()) > 0) {
      const label = (await free.first().getAttribute("aria-label"))!.replace(", Free", "");
      return { label, area };
    }
  }
  throw new Error("No free table on the floor: pay or void the open dine-in orders.");
}

test("takeaway: tap items, name the customer, pay cash with change, see the receipt", async ({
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

  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Order details" })).toBeVisible();
  await page.getByLabel("Customer name").fill("Amal");
  await page.getByRole("button", { name: "Done" }).click();

  await expect(page.getByRole("heading", { name: /^Payment · Amal/ })).toBeVisible();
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

  await page.getByRole("button", { name: "Type & customer" }).click();
  await page.getByRole("radio", { name: "Dine-in" }).click();
  await page.getByRole("tab", { name: "Terrace" }).click();
  const free = page.getByRole("button", { name: /^Table T\d$/ }).first();
  const tableName = (await free.getAttribute("aria-label"))!;
  await free.click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("order-title")).toHaveText(tableName);

  await page.getByRole("button", { name: "Rice & Kottu", exact: true }).click();
  await tapItem(page, "Chicken Kottu");
  const addons = page.getByRole("dialog");
  await expect(addons.getByRole("button", { name: /^Add/ })).toBeDisabled();
  await addons.getByRole("button", { name: /^Large/ }).click();
  await addons.getByRole("button", { name: /^Cheese/ }).click();
  await addons.getByRole("button", { name: "Add · 1,700.00" }).click();
  await expect(order(page).getByText("+ Large · + Cheese")).toBeVisible();

  await page.getByRole("button", { name: "Send to kitchen (1)" }).click();
  await expect(page.getByText(/Sent to the kitchen · Order \d+/)).toBeVisible();
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();

  await page.getByRole("button", { name: "Drinks", exact: true }).click();
  await tapItem(page, "King Coconut");
  await page.getByRole("button", { name: "Send to kitchen (1)" }).click();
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
  await page.getByRole("button", { name: "Type & customer" }).click();
  await page.getByRole("radio", { name: "Dine-in" }).click();
  await page.getByRole("tab", { name: "Terrace" }).click();
  await expect(page.getByRole("button", { name: tableName, exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a waiter's void needs a manager PIN (W6)", async ({ page }) => {
  const problems = watchConsole(page, [403]);
  await loginWithPin(page, "4444");
  await page.getByRole("button", { name: "Soups", exact: true }).click();
  await tapItem(page, "Crab Soup");
  await page.getByRole("button", { name: "Send to kitchen (1)" }).click();
  await page.getByLabel("Customer name").fill("Void test");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();

  await order(page).getByRole("button", { name: "Void Crab Soup" }).click();
  await page.getByLabel("Customer changed mind").check();
  await page.getByRole("button", { name: "No, not made" }).click();
  await page.getByRole("button", { name: "Void", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Manager approval needed" })).toBeVisible();
  const pad = page.getByRole("group", { name: "Manager PIN keypad" });
  for (const d of "2222") await pad.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Crab Soup voided")).toBeVisible();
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

  await page.getByRole("button", { name: "Send to kitchen (2)" }).click();
  await page.getByLabel("Customer name").fill("Combo test");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(order(page).getByText("Round 1 · sent")).toBeVisible();
  await expect(order(page).getByText("· Coca-Cola 330ml")).toBeVisible();

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /^Bill discount/ }).click();
  await page.getByRole("button", { name: "10%" }).click();
  await page.getByRole("button", { name: "Regular customer" }).click();
  await page.getByRole("button", { name: "Apply discount" }).click();
  await expect(page.getByText("Discount 10% applied")).toBeVisible();
  // 2,100 + 500 = 2,600; −260 = 2,340; VAT 18% = 421.20; 2,761.20 → 2,761.00.
  await expect(page.getByTestId("total")).toHaveText("Rs. 2,761.00");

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
  await page.getByRole("button", { name: "Send to kitchen (3)" }).click();
  await page.getByLabel("Customer name").fill("Split test");
  await page.getByRole("button", { name: "Done" }).click();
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
  await page.getByRole("button", { name: "Send to kitchen (1)" }).click();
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
  await expect(page.getByText(`Moved to table ${to.replace("Table ", "")}`)).toBeVisible();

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
    page.getByRole("button", { name: new RegExp(`^${to}, Occupied, Rs\\. `) }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // Pay, which frees the table for the next run.
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.getByRole("button", { name: "Exact" }).click();
  await page.getByRole("button", { name: "Complete payment" }).click();
  await expect(page.getByRole("heading", { name: /^Paid · Bill/ })).toBeVisible();
  expect(problems).toEqual([]);
});
