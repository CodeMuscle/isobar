import { expect, test, type Page } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

/** Every sidebar page. The first test checks this list against the sidebar itself. */
const ROUTES = [
  "/",
  "/gold-charts",
  "/ai-brief",
  "/session-clock",
  "/economic-calendar",
  "/fed-watch",
  "/key-levels",
  "/market-structure",
  "/signals",
  "/usd-dxy",
  "/correlations",
  "/volatility",
  "/algo-bot",
  "/positions",
  "/risk-sizing",
  "/risk-guard",
  "/alerts",
  "/execution",
  "/strategy-analytics",
  "/session-performance",
  "/rulebook",
  "/backtest",
  "/journal",
  "/settings",
];

const VIEWPORTS = {
  phone: { width: 360, height: 780 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
} as const;

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

test("the sidebar lists every page", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop);
  await page.goto(LIVE);
  const hrefs = await page
    .getByRole("complementary", { name: "Pages" })
    .getByRole("link")
    .evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
  expect([...new Set(hrefs)].sort()).toEqual([...ROUTES].sort());
});

for (const [name, viewport] of Object.entries(VIEWPORTS)) {
  test(`every page renders without sideways scrolling on ${name}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
    for (const route of ROUTES) {
      await page.goto(LIVE + route);
      await expect(page.locator("main").first(), route).toBeVisible();
      await expect(page.locator("main").first(), route).not.toBeEmpty();
      await page.waitForTimeout(400);
      expect(await overflow(page), `${route} is wider than the screen`).toBeLessThanOrEqual(0);
    }
    expect(errors).toEqual([]);
  });
}

test("on phones the sidebar opens as a drawer", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.phone);
  await page.goto(LIVE + "/journal");
  const link = page.locator("#sidebar").getByRole("link", { name: "Gold charts" });
  await expect(link).not.toBeInViewport();
  await page.getByRole("button", { name: "Open pages menu" }).click();
  await expect(link).toBeInViewport();
  await link.click();
  await expect(page).toHaveURL(/\/gold-charts$/);
  await expect(link).not.toBeInViewport();
});

test("journal imports an MT5 CSV, adds a manual trade and exports", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop);
  await page.goto(LIVE + "/journal");
  await expect(page.getByText("No closed trades yet")).toBeVisible();

  const csv = [
    "Time,Position,Symbol,Type,Volume,Price,S / L,T / P,Time,Price,Commission,Swap,Profit",
    "2026.12.14 10:00:00,501,XAUUSD,buy,0.50,4158.20,4149.00,4192.00,2026.12.14 12:00:00,4170.20,0,0,600.00",
    "2026.12.14 11:00:00,502,EURUSD,sell,1.00,1.05,,,2026.12.14 12:00:00,1.04,0,0,100.00",
  ].join("\n");
  await page.getByLabel("Times in the file are").selectOption("utc");
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "history.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.locator("p[role=status]")).toContainText(
    "Imported 1 gold trade. 1 row for other symbols left out.",
  );
  await expect(page.locator("table")).toContainText("+$600.00");

  // The same file again adds nothing.
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "history.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.locator("p[role=status]")).toContainText("1 already in the journal");

  await page.getByRole("button", { name: "Add manual trade" }).click();
  await page.getByLabel("Side").selectOption("-1");
  await page.getByLabel("Entry", { exact: true }).fill("4170");
  await page.getByLabel("Exit", { exact: true }).fill("4160");
  await page.getByLabel("Stop loss").fill("4160");
  await page.getByRole("button", { name: "Add to journal" }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("Stop must be above entry for a short");
  await page.getByLabel("Stop loss").fill("4175");
  await page.getByRole("button", { name: "Add to journal" }).click();
  // The manual form defaults to 0.50 lot: $600 imported plus $500 on this short.
  await expect(page.getByText(/^2 trades · net/)).toContainText("+$1,100.00");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV report" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^isobar-journal-\d{4}-\d{2}-\d{2}\.csv$/);
});

test("clicking a strategy shows its gold chart with timeframe tabs on the chart", async ({ page }) => {
  await page.goto(`${LIVE}/strategy-analytics`);
  const cards = page.getByTestId("strategy-cards");
  for (const name of ["Liquidity Sweep + MSS", "Previous Day High/Low Reversal", "Supply and Demand"])
    await expect(cards).toContainText(name);
  // All 18 show before any trade: the 3 playbook setups and the scanner's 15.
  await expect(page.getByTestId("strategy-group-playbook").getByRole("button")).toHaveCount(3);
  const scanner = page.getByTestId("strategy-group-scanner");
  await expect(scanner.getByRole("button")).toHaveCount(15);
  await expect(scanner.getByRole("button", { name: /ICT Silver Bullet/ })).toContainText("No trades yet");
  await expect(page.getByLabel("Strategy").locator("option")).toHaveCount(19);
  await expect(page.getByTestId("strategy-chart")).toHaveCount(0);
  await cards.getByRole("button", { name: /Supply and Demand/ }).click();
  const chart = page.getByTestId("strategy-chart");
  await expect(chart).toBeVisible();
  // The tabs sit inside the chart's own box; Supply and Demand opens on its 1H confirmation timeframe.
  const tabs = chart.getByRole("group", { name: "Chart timeframe" });
  await expect(tabs.getByRole("button", { name: "1H" })).toHaveAttribute("aria-pressed", "true");
  await tabs.getByRole("button", { name: "4H" }).click();
  await expect(tabs.getByRole("button", { name: "4H" })).toHaveAttribute("aria-pressed", "true");
  const lines = page.getByRole("group", { name: "Chart lines and zones" });
  await lines.getByRole("button", { name: /Paper trades/ }).click();
  await expect(lines.getByRole("button", { name: /Paper trades/ })).toHaveAttribute("aria-pressed", "false");
});

test("risk guard shows the trade sequence rule and paper trades are 0.50 lot", async ({ page }) => {
  await page.goto(`${LIVE}/risk-guard`);
  await expect(page.getByText("Trade sequence rule").first()).toBeVisible();
  await page.goto(`${LIVE}/risk-sizing`);
  await expect(page.getByRole("button", { name: /Open 0\.50 lot paper trade/ })).toBeVisible();
});
