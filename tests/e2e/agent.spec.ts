import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const PASS = "e2e passphrase";

test("the agent asks for the passphrase first", async ({ page }) => {
  await page.goto(`${LIVE}/agent`);
  await expect(page.getByRole("heading", { name: "Owner passphrase" })).toBeVisible();
  await page.getByLabel("Passphrase").fill(PASS);
  await page.getByRole("button", { name: "Check and save" }).click();
  await expect(page.getByRole("textbox", { name: "Message the agent" })).toBeVisible();
});

test("the agent answers from live tools, and a trade or alert waits for confirmation", async ({ page }) => {
  await page.goto(`${LIVE}/agent`);
  await page.evaluate((p) => {
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.removeItem("isobar.agent.v1");
    localStorage.removeItem("isobar.price-alerts.v1");
    localStorage.setItem("isobar.desk.v1", JSON.stringify({ open: [], closed: [] }));
  }, PASS);
  await page.reload();

  const box = page.getByRole("textbox", { name: "Message the agent" });
  await box.fill("Suggest a trade on gold");
  await box.press("Enter");
  await expect(page.getByText("Gold is trading around")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Live prices", { exact: true })).toBeVisible();
  const card = page.getByText("Needs your OK");
  await expect(card).toBeVisible();
  // Nothing is placed until the owner confirms.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("isobar.desk.v1") ?? "{}").open?.length ?? 0)).toBe(
    0,
  );
  await page.getByRole("button", { name: "Place paper trade" }).click();
  await expect(page.getByText(/Filled BUY 0\.50 at/)).toBeVisible();
  const open = await page.evaluate(() => JSON.parse(localStorage.getItem("isobar.desk.v1")!).open);
  expect(open).toHaveLength(1);
  expect(open[0]).toMatchObject({ symbol: "XAUUSD", side: 1, origin: "agent", lots: 0.5 });

  await box.fill("Set an alert above the high");
  await box.press("Enter");
  await expect(page.getByRole("button", { name: "Set alert" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Set alert" }).click();
  await expect(page.getByText("1 waiting")).toBeVisible();

  // The conversation survives a reload, with the cards' outcomes.
  await page.reload();
  await expect(page.getByText(/Filled BUY 0\.50 at/)).toBeVisible();
});

test("the agent page fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`${LIVE}/agent`);
  await page.evaluate((p) => localStorage.setItem("isobar.alert-passphrase", p), PASS);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Message the agent" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
