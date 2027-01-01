import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("Keys & config lists every key, and shows which are set to the owner only", async ({ page, request }) => {
  // Without the passphrase the server doesn't say which keys are set.
  const open = await (await request.get(`${LIVE}/api/health`)).json();
  expect(open).not.toHaveProperty("keys");
  expect(open).not.toHaveProperty("telegram");
  expect(open).not.toHaveProperty("runner");
  await page.goto(`${LIVE}/config`);
  await expect(page.getByTestId("config-locked")).toBeVisible();
  await page.evaluate(() => localStorage.setItem("isobar.alert-passphrase", "e2e passphrase"));
  await page.reload();
  await expect(page.getByTestId("config-locked")).toHaveCount(0);
  // "e2e passphrase" is 14 characters.
  await expect(page.getByTestId("config-short-passphrase")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Keys & config", level: 1 })).toBeVisible();
  const server = page.getByTestId("config-server");
  for (const name of ["ISOBAR_PASSPHRASE", "RUNNER_TICK_SECRET", "TELEGRAM_BOT_TOKEN", "GROQ_API_KEY"])
    await expect(server.getByText(name, { exact: true })).toBeVisible();
  // The test server sets the passphrase.
  await expect(server.getByRole("row", { name: /ISOBAR_PASSPHRASE/ })).toContainText("Set");
  await expect(page.getByTestId("config-github")).toContainText("ISOBAR_URL");
  await expect(page.getByRole("heading", { name: "Owner passphrase" })).toBeVisible();
  await expect(page.getByText("Runs in")).toBeVisible();
});

test("the sidebar puts Market weather and P&L under Market, and Insights below Trading & automation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${LIVE}/config`);
  const nav = page.getByRole("navigation").first();
  const text = (await nav.innerText()).replace(/\s+/g, " ");
  const at = (s: string) => text.indexOf(s);
  expect(at("Market weather")).toBeGreaterThan(at("News & Fed watch"));
  expect(at("P&L dashboard")).toBeGreaterThan(at("Market weather"));
  expect(at("P&L dashboard")).toBeLessThan(at("Gold key levels"));
  expect(at("Trading & automation")).toBeGreaterThan(at("Volatility monitor"));
  expect(at("Insights")).toBeGreaterThan(at("Execution monitor"));
  expect(at("Insights")).toBeLessThan(at("Strategy analytics"));
  await expect(nav.getByRole("link", { name: "Keys & config" })).toBeVisible();
});
