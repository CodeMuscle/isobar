import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const DAY = 864e5;

/** A paper account that rose to $51,000 and then lost $6,000, mostly on one bot strategy. */
function seed() {
  const now = Date.now();
  const t = (id: string, pnl: number, daysAgo: number, strategy = "Runner: Judas swing", origin = "strategy") => ({
    id,
    symbol: "XAUUSD",
    side: 1,
    lots: 0.5,
    entry: 4000,
    stop: 3990,
    target: 4030,
    openedAt: now - daysAgo * DAY - 36e5,
    exit: 4000 + pnl / 50,
    pnl,
    closedAt: now - daysAgo * DAY,
    strategy,
    origin,
  });
  return {
    open: [],
    closed: [
      t("a", 1000, 6),
      t("b", -1500, 5),
      t("c", -1000, 5, "Runner: VWAP + EMA trend"),
      t("d", 500, 4),
      t("e", -2000, 3),
      t("f", -1500, 2),
      t("g", -500, 1),
    ],
  };
}

test("the risk guard shows where the drawdown came from and applies a cautious restart on confirm", async ({
  page,
}) => {
  await page.goto(`${LIVE}/risk-guard`);
  await page.evaluate((desk) => {
    localStorage.setItem("isobar.desk.v1", JSON.stringify(desk));
    localStorage.removeItem("isobar.settings.v1");
    localStorage.removeItem("isobar.guard-state.v1");
    localStorage.removeItem("isobar.runner.v1");
  }, seed());
  await page.reload();

  const panel = page.getByTestId("drawdown");
  await expect(panel).toContainText("Down 11.76%");
  const rows = panel.getByTestId("drawdown-strategies").getByRole("row");
  await expect(rows.nth(1)).toContainText("Judas swing");
  await expect(rows.nth(1)).toContainText("−$5,000.00");
  await expect(panel.getByTestId("drawdown-worst")).toContainText("−$2,000.00");
  await expect(panel).toContainText("Longest losing run: 3 trades in a row");

  // The account limit (8%) locks new trades until the restart.
  await expect(page.getByText("Maximum account drawdown").locator("xpath=ancestor::li")).toContainText("Locks");
  const plan = panel.getByTestId("restart-plan");
  await expect(plan).toContainText("Switch off Judas swing");
  await plan.getByRole("button", { name: "Review the restart" }).click();
  await expect(plan.getByRole("alertdialog")).toContainText("trade at half size");
  await plan.getByTestId("restart-apply").click();
  await expect(plan.getByRole("status")).toContainText("Restart plan applied");

  const stored = await page.evaluate(() => ({
    settings: JSON.parse(localStorage.getItem("isobar.settings.v1") ?? "{}"),
    gs: JSON.parse(localStorage.getItem("isobar.guard-state.v1") ?? "{}"),
    runner: JSON.parse(localStorage.getItem("isobar.runner.v1") ?? "{}"),
  }));
  expect(stored.settings.sizeFactor).toBe(0.5);
  expect(stored.gs.peakFrom.equity).toBe(45_000);
  expect(stored.runner.off).toContain("Judas swing");
  // The account limit measures from the fresh high now. (Other limits, such as trading hours, may still hold.)
  const acc = page.getByText("Maximum account drawdown").locator("xpath=ancestor::li");
  await expect(acc).toContainText("0.00% of 8%");
  await expect(acc).toContainText("OK");

  // Half size can be undone from the same place.
  await plan.getByRole("button", { name: "Back to full size" }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("isobar.settings.v1") ?? "{}").sizeFactor)).toBe(
    undefined,
  );
});
