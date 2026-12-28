import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("Zone log adds a zone, keeps it after a reload, and deletes it", async ({ page }) => {
  await page.goto(`${LIVE}/zone-log`);
  await page.evaluate(() => localStorage.removeItem("isobar.zone-log.v1"));
  await page.reload();
  await expect(page.getByText("No zones yet")).toBeVisible();
  await page.getByRole("button", { name: /Sell zone/ }).click();
  await page.getByLabel("Zone low (or price)").fill("3700");
  await page.getByLabel("Zone high").fill("3710");
  await page.getByLabel("Size").fill("500");
  await page.getByRole("button", { name: "Add zone" }).click();
  const list = page.getByTestId("zone-list");
  await expect(list.getByText("3,700.00–3,710.00")).toBeVisible();
  await expect(list.getByText("Sell")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("zone-list").getByText("size 500")).toBeVisible();
  await page.getByRole("button", { name: /Delete zone/ }).click();
  await expect(page.getByText("No zones yet")).toBeVisible();
});

test("Zone log refuses a zone with no price", async ({ page }) => {
  await page.goto(`${LIVE}/zone-log`);
  await page.getByRole("button", { name: "Add zone" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "price" })).toBeVisible();
});
