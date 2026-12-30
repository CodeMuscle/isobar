import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const PASS = "e2e passphrase";
const TICK = "e2e tick";

const strategy = (name: string, verdict: "keep" | "watch" | "off", traded = true) => ({
  name,
  group: "Desk plan",
  traded,
  from: Date.UTC(2009, 2, 16),
  to: Date.UTC(2026, 10, 13),
  trades: 229,
  winRate: 44.5,
  profitFactor: verdict === "keep" ? 1.64 : 0.9,
  avgR: verdict === "keep" ? 0.22 : -0.04,
  totalR: verdict === "keep" ? 50.6 : -20,
  maxDrawdownPct: 2.5,
  returnPct: 25.2,
  profitableYears: 15,
  years: 18,
  recentR: 19,
  recentTrades: 36,
  last12R: 8.8,
  byYear: [
    { year: 2024, r: 2.2, trades: 13 },
    { year: 2025, r: -1.8, trades: 14 },
  ],
  verdict,
  reasons: verdict === "keep" ? ["Clears every rule"] : ["Lost 0.04R a trade on average after costs"],
});

test.beforeEach(async ({ page }) => {
  await page.goto(`${LIVE}/strategy-review`);
  await page.evaluate((p) => {
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.removeItem("isobar.runner.v1");
  }, PASS);
});

test("uploads HistData minutes as 5M months on the server", async ({ page }) => {
  await page.reload();
  const csv = "2011.03.02,10:01,1420.5,1421,1420,1420.8,0\n2011.03.02,10:07,1421,1422,1420.9,1421.5,0\n";
  await page
    .getByTestId("history-files")
    .setInputFiles({ name: "DAT_MT_XAUUSD_M1_201103.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByTestId("history-status")).toHaveText(/Done: 1 month sent from 1 file\./);
  const res = await page.request.get(`${LIVE}/api/review/bars?month=2011-03`, {
    headers: { authorization: `Bearer ${TICK}` },
  });
  expect(await res.text()).toBe("1299078000,1420.5,1421,1420,1420.8\n1299078300,1421,1422,1420.9,1421.5");
  // The review job can read it; nobody else can.
  expect((await page.request.get(`${LIVE}/api/review/bars?month=2011-03`)).status()).toBe(401);
});

test("uploads a Dukascopy CSV of 5M bars, read in UTC", async ({ page }) => {
  await page.reload();
  const t0 = Date.UTC(2012, 4, 7, 9, 0);
  const csv = [
    "timestamp,open,high,low,close,volume",
    `${t0},1640.2,1641,1640,1640.8,1`,
    `${t0 + 300_000},1640.8,1642,1640.5,1641.9,1`,
  ].join("\n");
  await page
    .getByTestId("history-files")
    .setInputFiles({ name: "xauusd-m5-bid-2009-01-01-2026-12-30.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByTestId("history-status")).toHaveText(/Done: 1 month sent from 1 file\./);
  const res = await page.request.get(`${LIVE}/api/review/bars?month=2012-05`, {
    headers: { authorization: `Bearer ${TICK}` },
  });
  expect(await res.text()).toBe(`${t0 / 1000},1640.2,1641,1640,1640.8\n${t0 / 1000 + 300},1640.8,1642,1640.5,1641.9`);
});

test("shows the weekly verdicts and applies them to the bot only when confirmed", async ({ page }) => {
  const report = {
    generatedAt: Date.UTC(2026, 11, 26, 3, 40),
    dataFrom: Date.UTC(2009, 2, 15),
    dataTo: Date.UTC(2026, 11, 25),
    bars: 1_250_000,
    durationSec: 1500,
    strategies: [
      strategy("Daily breakout swing", "keep"),
      strategy("London range breakout", "off"),
      strategy("NR7 breakout", "off", false),
    ],
  };
  const posted = await page.request.post(`${LIVE}/api/review`, {
    headers: { authorization: `Bearer ${TICK}` },
    data: report,
  });
  expect(posted.status()).toBe(200);
  expect((await page.request.post(`${LIVE}/api/review`, { data: report })).status()).toBe(401);

  await page.reload();
  await expect(page.getByTestId("review-keep")).toContainText("1");
  const list = page.getByTestId("review-list");
  await expect(list.locator("li[data-verdict]")).toHaveCount(3);
  await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Keep" }).click();
  await expect(list.locator("li[data-verdict]")).toHaveCount(1);
  await expect(list).toContainText("Daily breakout swing");

  const apply = page.locator("#apply");
  await expect(apply).toContainText("Switch off: London range breakout");
  await apply.getByRole("button", { name: "Apply these changes" }).click();
  await apply.getByTestId("review-apply").click();
  await expect(apply).toContainText("Up to date");
  const off = await page.evaluate(() => JSON.parse(localStorage.getItem("isobar.runner.v1") ?? "{}").off);
  expect(off).toEqual(["London range breakout"]);
});

test("refuses a review on too little history and won't apply one already stored", async ({ page }) => {
  const short = {
    generatedAt: Date.UTC(2026, 11, 29, 19, 58),
    dataFrom: Date.UTC(2026, 11, 1),
    dataTo: Date.UTC(2026, 11, 29),
    bars: 5_000,
    durationSec: 120,
    strategies: [strategy("Daily breakout swing", "off"), strategy("London range breakout", "off")],
  };
  const posted = await page.request.post(`${LIVE}/api/review`, {
    headers: { authorization: `Bearer ${TICK}` },
    data: short,
  });
  expect(posted.status()).toBe(422);
  expect((await posted.json()).error).toMatch(/only 1 month of history; it needs at least 3 years/);

  // One stored before the check existed: shown with a warning, and Apply is gone.
  await page.route("**/api/review", (r) =>
    r.request().method() === "GET" ? r.fulfill({ json: { report: short, previous: null, index: {} } }) : r.fallback(),
  );
  await page.reload();
  const apply = page.locator("#apply");
  await expect(apply.getByTestId("review-short-history")).toContainText("needs at least 3 years");
  await expect(apply).toContainText("Can't apply");
  await expect(apply.getByRole("button", { name: "Apply these changes" })).toHaveCount(0);
  await page.goto(`${LIVE}/report`);
  await expect(page.getByTestId("report-short-history")).toContainText("aren't a reason to change the bot");
});
