import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const DOWN = "http://127.0.0.1:3101";

test.describe("with live upstreams (mocked)", () => {
  test("streams prices, candles and the calendar", async ({ page }) => {
    await page.goto(LIVE);
    for (const id of ["XAUUSD", "BTCUSD", "WTOIL", "USTEC"]) {
      const card = page.getByTestId(`ticker-${id}`);
      await expect(card.locator("[data-state]")).toHaveAttribute("data-state", "live", { timeout: 15_000 });
      await expect(card).toContainText(/\d{1,3}(,\d{3})*\.\d{2}/);
    }
    await expect(page.getByTestId("news-band")).toContainText("CPI m/m");
    await expect(page.getByTestId("news-band")).toContainText("Higher than 0.3%");
    await expect(page.getByTestId("ohlc")).toContainText(/O \d/);
    // Gold only: the home calendar keeps US releases.
    await expect(page.getByTestId("calendar")).toContainText("Core CPI m/m");
    await expect(page.getByTestId("calendar")).not.toContainText("Claimant Count Change");
    await expect(page.getByTestId("news-band")).toContainText("Dollar up → Gold down");
    await expect(page.getByTestId("ticker-WTOIL")).toHaveAttribute("title", "biquote");
  });

  test("live chart, strategy scanner and news", async ({ page }) => {
    await page.goto(LIVE);
    const chart = page.getByTestId("live-chart");
    await expect(chart).toContainText("Live gold chart");
    await expect(page.getByTestId("last-tick")).toContainText(
      /Last tick \d{1,2}:\d{2}:\d{2}\.\d{3} [AP]M IST · biquote/,
      {
        timeout: 15_000,
      },
    );
    // Each kind of line on the chart turns on and off, and the choice survives a reload.
    const lines = chart.getByRole("group", { name: "Chart lines and zones" });
    const kinds = lines.locator('button[aria-pressed="true"]');
    await expect(kinds.first()).toBeVisible({ timeout: 15_000 });
    await lines.getByRole("button", { name: "Hide all" }).click();
    await expect(lines.locator('button[aria-pressed="true"]')).toHaveCount(0);
    await page.reload();
    await expect(
      chart.getByRole("group", { name: "Chart lines and zones" }).locator('button[aria-pressed="false"]').first(),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      chart.getByRole("group", { name: "Chart lines and zones" }).locator('button[aria-pressed="true"]'),
    ).toHaveCount(0);
    await chart.getByRole("group", { name: "Chart lines and zones" }).getByRole("button", { name: "Show all" }).click();
    await expect(
      chart.getByRole("group", { name: "Chart lines and zones" }).locator('button[aria-pressed="false"]'),
    ).toHaveCount(0);
    const scanner = page.getByTestId("strategies");
    await expect(scanner).toContainText("Strategy scanner · XAUUSD 5m");
    await expect(scanner).toContainText(/\d+ active · \d+ watching/);
    await scanner.getByRole("tab", { name: "CRT" }).click();
    await expect(scanner.getByRole("tab", { name: "CRT" })).toHaveAttribute("data-state", "active");
    const news = page.getByTestId("news");
    await expect(news.locator("[data-state]").first()).toHaveAttribute("data-state", "live");
    await expect(news).toContainText("Gold climbs as traders price in a Fed rate cut");
    // Gold only: oil and Nasdaq stories stay off the home page.
    await expect(news).not.toContainText("OPEC+");
    await expect(news).not.toContainText("Nvidia");
    await news.getByRole("tab", { name: "Gold", exact: true }).click();
    await expect(news).toContainText("Gold climbs");
  });

  test("planned stream rotation reconnects without a gap", async ({ page }) => {
    await page.goto(LIVE);
    const chip = page.getByTestId("ticker-XAUUSD").locator("[data-state]");
    await expect(chip).toHaveAttribute("data-state", "live", { timeout: 15_000 });
    const rotated = page.waitForRequest((r) => r.url().endsWith("/api/stream"), { timeout: 10_000 });
    const states = new Set<string>();
    const until = Date.now() + 8_000;
    while (Date.now() < until) {
      states.add((await chip.getAttribute("data-state")) ?? "");
      await page.waitForTimeout(200);
    }
    await rotated;
    expect([...states]).toEqual(["live"]);
  });

  test("paper trade opens at the live price and closes", async ({ page }) => {
    await page.goto(LIVE);
    await expect(page.getByTestId("ticker-XAUUSD").locator("[data-state]")).toHaveAttribute("data-state", "live", {
      timeout: 15_000,
    });
    await page.getByRole("button", { name: "New paper trade" }).click();
    await page.getByLabel("Stop").fill("4000");
    await page.getByRole("button", { name: "Buy XAUUSD" }).click();
    await expect(page.getByTestId("position")).toHaveCount(1);
    await expect(page.getByTestId("position")).toContainText("0.50 lot");
    await page.getByRole("button", { name: "Close XAUUSD position" }).click();
    await expect(page.getByTestId("position")).toHaveCount(0);
  });

  test("one upstream connection however many tabs", async ({ browser, request }) => {
    const ctx = await browser.newContext();
    const pages = await Promise.all([1, 2, 3].map(() => ctx.newPage()));
    await Promise.all(pages.map((p) => p.goto(LIVE)));
    await expect
      .poll(async () => (await (await request.get(`${LIVE}/api/health`)).json()).hub.listeners)
      .toBeGreaterThanOrEqual(3);
    const health = await (await request.get(`${LIVE}/api/health`)).json();
    // USTEC isn't streamed by the mock: it stays live through one-second quote polling.
    expect(health.hub.transports).toMatchObject({ XAUUSD: "ws", WTOIL: "ws", USTEC: "poll", BTCUSD: "ws" });
    expect(health.hub.biquoteStreamAgeSeconds.USTEC).toBeNull();
    expect(health.hub.biquoteSymbols).toMatchObject({ XAUUSD: "XAUUSD", WTOIL: "XTIUSD", USTEC: "NAS100" });
    expect(JSON.stringify(health)).not.toMatch(/test-key|test-fh/);
    await ctx.close();
  });
});

test.describe("with upstreams unavailable", () => {
  test("every widget says so instead of showing numbers", async ({ page }) => {
    await page.goto(DOWN);
    for (const id of ["XAUUSD", "WTOIL", "USTEC"]) {
      const card = page.getByTestId(`ticker-${id}`);
      await expect(card.locator("[data-state]")).toHaveAttribute("data-state", "unconfigured");
      await expect(card).toContainText("—");
    }
    await expect(page.getByTestId("ticker-BTCUSD").locator("[data-state]")).toHaveAttribute(
      "data-state",
      /disconnected|connecting/,
    );
    await expect(page.getByTestId("news-band")).toContainText("Economic calendar unavailable");
    await expect(page.getByTestId("countdown")).toContainText("--");
    await expect(page.getByTestId("calendar")).toContainText("Calendar unavailable");
    await expect(page.getByText("No candle data")).toBeVisible();
    await expect(page.getByTestId("news")).toContainText("Add FINNHUB_API_KEY");
  });
});
