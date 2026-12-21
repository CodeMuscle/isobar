import { expect, test, type Browser, type Page } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const PASS = "e2e passphrase";

async function savePassphrase(page: Page, value = PASS) {
  await page.goto(`${LIVE}/settings`);
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Owner passphrase" }) });
  await panel.getByLabel("Passphrase").fill(value);
  await panel.getByRole("button", { name: "Check and save" }).click();
}

async function freshDevice(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  return { ctx, page: await ctx.newPage() };
}

test.describe.configure({ mode: "serial" });

test("the passphrase is checked before it is saved", async ({ page }) => {
  await savePassphrase(page, "not it");
  await expect(page.locator("p[role=alert]").filter({ hasText: "Wrong passphrase" })).toBeVisible();
  await page
    .locator("section", { has: page.getByRole("heading", { name: "Owner passphrase" }) })
    .getByLabel("Passphrase")
    .fill(PASS);
  await page.getByRole("button", { name: "Check and save" }).click();
  await expect(page.getByText("Saved in this browser", { exact: true })).toBeVisible();
});

test("sync carries trades and settings to another device, encrypted", async ({ browser, request }) => {
  // Start from an empty server copy.
  await request.delete(`${LIVE}/api/sync`, { headers: { "x-isobar-passphrase": PASS } });

  const a = await freshDevice(browser);
  await a.page.goto(`${LIVE}/settings`);
  await a.page.evaluate(() => {
    const now = Date.now();
    localStorage.setItem(
      "isobar.desk.v1",
      JSON.stringify({
        open: [],
        closed: [
          {
            id: "sync-trade-1",
            symbol: "XAUUSD",
            side: 1,
            lots: 0.1,
            entry: 4100,
            stop: null,
            target: null,
            openedAt: now - 3_600_000,
            exit: 4110,
            pnl: 100,
            closedAt: now - 60_000,
            strategy: "Synced strategy",
          },
        ],
      }),
    );
  });
  await savePassphrase(a.page);
  await a.page.getByRole("button", { name: "Turn on sync" }).click();
  await expect(a.page.locator("p[role=status]").filter({ hasText: "Sync is on." })).toBeVisible();
  await expect(a.page.getByText(/Last synced/)).toBeVisible();

  // What the server holds is sealed: no trade data in clear.
  const raw = await (
    await request.get(`${LIVE}/api/sync?since=-1`, { headers: { "x-isobar-passphrase": PASS } })
  ).json();
  expect(raw.data).toMatch(/^v1\./);
  expect(raw.data).not.toContain("Synced strategy");

  const b = await freshDevice(browser);
  await savePassphrase(b.page);
  await b.page.getByRole("button", { name: "Turn on sync" }).click();
  await expect(b.page.locator("p[role=status]").filter({ hasText: "Sync is on." })).toBeVisible();
  await b.page.goto(`${LIVE}/journal`);
  await expect(b.page.locator("td", { hasText: "Synced strategy" }).first()).toBeVisible();

  await a.ctx.close();
  await b.ctx.close();
});

test("the MT5 bridge reports an account and its closed gold trades reach the journal", async ({ page, request }) => {
  page.on("dialog", (d) => d.accept());
  await savePassphrase(page);
  await page.getByRole("button", { name: /Make (a bridge|a new) token/ }).click();
  const token = await page.getByLabel("Bridge token").inputValue();
  expect(token).toMatch(/^isb_/);

  // Pretend to be the Expert Advisor on a UTC+2 broker.
  const off = 7200;
  const t = Math.floor(Date.now() / 1000) + off;
  const res = await request.post(`${LIVE}/api/mt5/push`, {
    headers: { "x-bridge-token": token },
    data: {
      v: 1,
      ea: "1.0",
      offset: off,
      every: 60,
      gold: "XAUUSD",
      account: {
        login: 5550123,
        server: "Demo-Server",
        currency: "USD",
        leverage: 100,
        balance: 10250,
        equity: 10300.5,
        margin: 40,
        freeMargin: 10260.5,
        profit: 50.5,
        tradeMode: "demo",
      },
      positions: [
        {
          ticket: 77,
          symbol: "XAUUSD",
          type: "buy",
          volume: 0.2,
          priceOpen: 4150,
          sl: 4130,
          tp: 4200,
          priceCurrent: 4152.5,
          profit: 50,
          swap: 0.5,
          time: t - 600,
        },
      ],
      deals: [
        {
          ticket: 1,
          position: 900,
          symbol: "XAUUSD",
          type: "sell",
          entry: "in",
          volume: 0.1,
          price: 4160,
          profit: 0,
          swap: 0,
          commission: -0.35,
          time: t - 7200,
        },
        {
          ticket: 2,
          position: 900,
          symbol: "XAUUSD",
          type: "buy",
          entry: "out",
          volume: 0.1,
          price: 4140,
          profit: 200,
          swap: 0,
          commission: -0.35,
          time: t - 3600,
          reason: "tp",
        },
      ],
    },
  });
  expect(res.status()).toBe(200);
  expect(
    (await request.post(`${LIVE}/api/mt5/push`, { headers: { "x-bridge-token": "isb_wrong" }, data: {} })).status(),
  ).toBe(401);

  await page.goto(`${LIVE}/positions`);
  const mt5 = page.locator("section", { has: page.getByRole("heading", { name: "MT5 account · read-only" }) });
  await expect(mt5.getByText("5550123 · Demo-Server")).toBeVisible();
  await expect(mt5.getByText("Live from MT5")).toBeVisible();

  await page.goto(`${LIVE}/journal`);
  await page.getByRole("button", { name: "Import MT5 trades" }).click();
  await expect(page.locator("p[role=status]").filter({ hasText: "Added 1 closed MT5 trade" })).toBeVisible();
  await page.getByRole("button", { name: "Import MT5 trades" }).click();
  await expect(page.locator("p[role=status]").filter({ hasText: "No new closed XAUUSD trades" })).toBeVisible();

  await page.goto(`${LIVE}/algo-bot`);
  await expect(page.getByText("Read-only · 5550123")).toBeVisible();
});

test("imported price history feeds the backtest", async ({ page }) => {
  await page.goto(`${LIVE}/settings`);
  const start = Date.UTC(2020, 0, 6, 0) / 1000;
  const lines = ["<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>"];
  for (let i = 0; i < 3000; i++) {
    const d = new Date((start + i * 3600) * 1000);
    const p = 1550 + 40 * Math.sin(i / 60) + i * 0.05;
    const date = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")}`;
    const time = `${String(d.getUTCHours()).padStart(2, "0")}:00:00`;
    lines.push([date, time, p, p + 3, p - 3, p + 1, 100, 0, 20].join("\t"));
  }
  await page
    .locator("section", { has: page.getByRole("heading", { name: "Price history for backtests" }) })
    .locator("input[type=file]")
    .setInputFiles({ name: "XAUUSD_H1.csv", mimeType: "text/csv", buffer: Buffer.from(lines.join("\n")) });
  await expect(page.locator("p[role=status]").filter({ hasText: "Imported 3,000 H1 bars" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "H1", exact: true })).toBeVisible();

  await page.goto(`${LIVE}/backtest`);
  await page.getByRole("button", { name: "Imported history" }).click();
  await expect(page.getByText(/Data available: .*2020.* on 1H \(3,000 candles/)).toBeVisible();
  await page.getByRole("button", { name: "Run backtest" }).click();
  const check = page.getByTestId("bt-data-check");
  await expect(check).toContainText("Candle check passed", { timeout: 30_000 });
  await expect(check).toContainText(/Imported history · 1H · 3,000 candles .* data id [0-9a-f]{8}/);
  await expect(page.getByRole("heading", { name: "More measures" })).toBeVisible();
  await expect(page.getByText("Costs paid")).toBeVisible();
  await expect(page.getByTestId("bt-split")).toContainText("Out of sample");
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBe(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/bt-${width}.png`, fullPage: true });
  }
});

test("the AI brief falls back to Groq when Gemini is out of quota", async ({ page }) => {
  await page.goto(`${LIVE}/ai-brief`);
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Written brief · Groq" }) });
  await expect(panel.getByText("Gold holds its range ahead of US data")).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText("Made-up level")).toHaveCount(0);
  await expect(panel.getByText(/openai\/gpt-oss-120b/)).toBeVisible();
});
