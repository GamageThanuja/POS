import { expect, test } from "@playwright/test";

test("liveness endpoint answers", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: "ok", service: "web" });
});

test("readiness reports database and realtime", async ({ request }) => {
  const res = await request.get("/api/health/ready");
  const body = await res.json();
  expect(Object.keys(body.checks).sort()).toEqual(["database", "realtime"]);
  expect(body.checks.database.ok).toBe(true);
});

test("status page renders without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
  });
  await page.goto("/status");
  await expect(page.getByRole("heading", { name: "Restaurant POS" })).toBeVisible();
  await expect(page.getByText("Database")).toBeVisible();
  expect(errors).toEqual([]);
});

test("security and correlation headers are set", async ({ request }) => {
  const res = await request.get("/api/health");
  const h = res.headers();
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-powered-by"]).toBeUndefined();
  expect(h["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
});
