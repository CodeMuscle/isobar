import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const PASS = "e2e passphrase";
const TICK = "e2e tick";

const strategy = (name: string, verdict: "keep" | "watch" | "off", totalR: number) => ({
  name,
  group: "Desk plan",
  traded: true,
  from: Date.UTC(2009, 2, 16),
  to: Date.UTC(2026, 10, 13),
  trades: 200,
  winRate: 44.5,
  profitFactor: verdict === "keep" ? 1.6 : 0.9,
  avgR: totalR / 200,
  totalR,
  maxDrawdownPct: 2.5,
  returnPct: 25.2,
  profitableYears: 12,
  years: 18,
  recentR: 1,
  recentTrades: 30,
  last12R: 2,
  byYear: [2009, 2015, 2020, 2026].map((year, i) => ({ year, r: (i % 2 ? -1 : 1) * (5 + i), trades: 12 })),
  curve: [
    [Date.UTC(2009, 3, 1), -2],
    [Date.UTC(2015, 0, 1), totalR / 2],
    [Date.UTC(2026, 9, 1), totalR],
  ],
  verdict,
  reasons: [],
});

const report = (at: number, swingR: number, londonVerdict: "watch" | "off") => ({
  generatedAt: at,
  dataFrom: Date.UTC(2009, 2, 15),
  dataTo: Date.UTC(2026, 11, 25),
  bars: 1_250_000,
  durationSec: 1320,
  strategies: [strategy("Daily breakout swing", "keep", swingR), strategy("London range breakout", londonVerdict, -30)],
});

test("the strategy & build report shows the review, the changes since the last one, the bot's trades and the build", async ({
  page,
}) => {
  for (const r of [
    report(Date.UTC(2026, 11, 27, 3, 40), 48, "watch"),
    report(Date.UTC(2026, 11, 28, 3, 40), 50.6, "off"),
  ]) {
    const res = await page.request.post(`${LIVE}/api/review`, {
      headers: { authorization: `Bearer ${TICK}` },
      data: r,
    });
    expect(res.status()).toBe(200);
  }
  await page.goto(`${LIVE}/report`);
  await page.evaluate((p) => {
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.setItem(
      "isobar.desk.v1",
      JSON.stringify({
        open: [],
        closed: [
          {
            id: "srv-e2e-1",
            symbol: "XAUUSD",
            side: 1,
            lots: 0.5,
            entry: 4000,
            stop: 3990,
            target: 4020,
            openedAt: Date.UTC(2026, 11, 20),
            exit: 4020,
            pnl: 1000,
            closedAt: Date.UTC(2026, 11, 21),
            strategy: "Daily breakout swing",
            origin: "strategy",
            reason: "target",
          },
        ],
      }),
    );
  }, PASS);
  await page.reload();

  const r = page.getByTestId("build-report");
  await expect(r.getByRole("heading", { name: "1 of 2 strategies make money after costs" })).toBeVisible();
  await expect(r).toContainText("Keep: Daily breakout swing");

  // Since the last review: R gained, and a verdict that moved.
  const card = page.getByTestId("report-scorecard");
  const swing = card.getByRole("row").filter({ hasText: "Daily breakout swing" });
  await expect(swing).toContainText("+2.6R");
  await expect(card.getByRole("row").filter({ hasText: "London range breakout" })).toContainText("was Watch");
  await card.getByRole("button", { name: "Total R" }).click();
  await expect(card.getByRole("row").nth(1)).toContainText("Daily breakout swing");

  // The bot's closed trade against the backtest.
  await expect(page.getByTestId("report-live")).toContainText("1 trade so far: too few to compare.");
  await expect(page.getByTestId("report-live")).toContainText("+2.00R");

  // The 3D view and the flat heatmap.
  await expect(page.getByRole("img", { name: /3D landscape of yearly results/ })).toBeVisible();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Flat" }).click();
  await expect(page.getByRole("img", { name: /Heatmap of yearly results/ })).toBeVisible();

  // Running totals: pick a line out.
  const pick = page.getByRole("button", { name: "London range" });
  await pick.click();
  await expect(pick).toHaveAttribute("aria-pressed", "true");

  // The build timeline from GitHub: merged pull requests only.
  const tl = page.getByTestId("report-timeline");
  await expect(tl.getByRole("img")).toHaveAccessibleName(/^3 releases/);
  await expect(page.getByRole("listitem").filter({ hasText: "20 Dec 2026 · Trades on the chart" })).toBeVisible();
  await expect(page.getByText("Closed without merging")).toHaveCount(0);
});

test("the report asks for the passphrase first", async ({ page }) => {
  await page.goto(`${LIVE}/report`);
  await page.evaluate(() => localStorage.removeItem("isobar.alert-passphrase"));
  await page.reload();
  await expect(page.getByText("Enter the owner passphrase")).toBeVisible();
});
