import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("first run stops the bot and starts the runner today", async ({ page }) => {
  await page.goto(`${LIVE}/strategy-report`);
  await page.evaluate(() => {
    localStorage.removeItem("isobar.runner.v1");
    localStorage.setItem(
      "isobar.bot.v1",
      JSON.stringify({
        status: "running",
        since: Date.now(),
        strategies: [],
        tf: "15m",
        autoTrade: true,
        minConfirm: 2,
        seen: [],
        log: [],
      }),
    );
  });
  await page.reload();
  await expect(page.getByText(/Runner on\. It trades every day/)).toBeAttached();
  const state = await page.evaluate(() => ({
    bot: JSON.parse(localStorage.getItem("isobar.bot.v1")!).status,
    runner: JSON.parse(localStorage.getItem("isobar.runner.v1")!),
    settings: JSON.parse(localStorage.getItem("isobar.settings.v1") ?? "{}"),
  }));
  expect(state.bot).toBe("stopped");
  expect(state.runner.startDay).toBeLessThanOrEqual(Date.now());
  expect(Date.now() - state.runner.startDay).toBeLessThan(86_400_000);
  expect(state.settings.pnlFrom).toBe(state.runner.startDay);
});

test("the report puts each day's P&L in the calendar and judges each strategy", async ({ page }) => {
  await page.goto(`${LIVE}/strategy-report`);
  await page.evaluate(() => {
    const H = 3_600_000;
    const IST = 330 * 60_000;
    const today = Math.floor((Date.now() + IST) / 864e5) * 864e5 - IST;
    const start = today - 2 * 864e5;
    const trade = (strategy: string, pnl: number, day: number, i: number) => ({
      id: `${strategy}-${day}-${i}`,
      symbol: "XAUUSD",
      side: 1,
      lots: 0.5,
      entry: 4000,
      stop: 3990,
      target: 4030,
      openedAt: start + day * 864e5 + (i + 1) * H,
      exit: 4000 + pnl / 50,
      pnl,
      closedAt: start + day * 864e5 + (i + 1) * H + 600_000,
      strategy,
      origin: "strategy",
      reason: pnl > 0 ? "target" : "stop",
    });
    const closed = [];
    for (let i = 0; i < 12; i++) closed.push(trade("Fair value gap retest", i % 3 === 0 ? -100 : 250, i % 2, i));
    closed.push(trade("Judas swing", -150, 0, 13));
    localStorage.setItem("isobar.desk.v1", JSON.stringify({ open: [], closed }));
    localStorage.setItem(
      "isobar.runner.v1",
      JSON.stringify({ on: true, startDay: start, tf: "15m", off: [], seen: [], log: [], resetFor: start }),
    );
  });
  await page.reload();
  await expect(page.getByText("Running", { exact: true })).toBeVisible();
  // 12 FVG trades: 4 losses of $100, 8 wins of $250; plus one Judas loss of $150.
  await expect(page.getByText("+$1,450.00").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: /: \+\$/ }).first()).toBeVisible();
  const row = page.getByRole("row", { name: /Fair value gap retest/ });
  await expect(row.getByText("Best")).toBeVisible();
  await expect(page.getByRole("row", { name: /Judas swing/ }).getByText("Too early")).toBeVisible();

  await page.getByRole("button", { name: "Weekly" }).click();
  await expect(page.getByRole("list", { name: /P&L by week/ })).toBeVisible();
  await page.getByRole("button", { name: "Monthly" }).click();
  await expect(page.getByText(/this year/)).toBeVisible();

  await page.getByLabel("Strategy", { exact: true }).selectOption("Judas swing");
  await expect(page.getByText("−$150.00").first()).toBeVisible();
});
