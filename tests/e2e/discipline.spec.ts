import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("trade rules set on the Risk guard page are checked before a desk order", async ({ page }) => {
  await page.goto(`${LIVE}/risk-guard`);
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Trade rules" }) });
  await panel.getByLabel("Minimum reward-to-risk").fill("2");
  await panel.getByRole("button", { name: "Save trade rules" }).click();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("isobar.guard.v1")!).rules.minRR))
    .toBe(2);

  await page.goto(LIVE);
  await expect(page.getByTestId("ticker-XAUUSD").locator("[data-state]")).toHaveAttribute("data-state", "live", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "New paper trade" }).click();
  const dialog = page.getByRole("dialog");
  const price = Number((await dialog.locator("b.num").first().textContent())!.replace(/,/g, ""));
  expect(price).toBeGreaterThan(0);
  await dialog.getByLabel("Stop").fill((price - 10).toFixed(2));
  await dialog.getByLabel("Target").fill((price + 13).toFixed(2));
  const rules = dialog.getByTestId("trade-rules");
  await expect(rules).toContainText("Fails · Reward-to-risk");
  await expect(rules).toContainText("Rule: at least 1:2");
  await expect(dialog.getByRole("button", { name: "Buy XAUUSD" })).toBeDisabled();

  await dialog.getByLabel("Target").fill((price + 25).toFixed(2));
  await expect(rules).toContainText("Pass · Reward-to-risk");
  await expect(dialog.getByRole("button", { name: "Buy XAUUSD" })).toBeEnabled();

  // Turn the rule back off for the other tests.
  await page.evaluate(() => {
    const g = JSON.parse(localStorage.getItem("isobar.guard.v1")!);
    localStorage.setItem("isobar.guard.v1", JSON.stringify({ ...g, rules: { ...g.rules, minRR: 0 } }));
  });
});

test("the Discipline page counts measurable deviations from the rules", async ({ page }) => {
  await page.goto(`${LIVE}/discipline`);
  await page.evaluate(() => {
    const M = 60_000;
    const t0 = Date.now() - 2 * 864e5;
    const trade = (id: string, over: Record<string, unknown>) => ({
      id,
      symbol: "XAUUSD",
      side: 1,
      lots: 0.5,
      entry: 2000,
      stop: 1990,
      target: 2030,
      openedAt: t0,
      exit: 2030,
      pnl: 1500,
      closedAt: t0 + 30 * M,
      origin: "desk",
      reason: "target",
      ...over,
    });
    localStorage.setItem(
      "isobar.desk.v1",
      JSON.stringify({
        open: [],
        closed: [
          trade("a1111111-a", { pnl: -500, exit: 1990, reason: "stop", closedAt: t0 + 10 * M }),
          trade("b2222222-b", {
            openedAt: t0 + 12 * M,
            closedAt: t0 + 40 * M,
            origin: "bot",
            reason: "manual",
            stop: null,
          }),
        ],
      }),
    );
    localStorage.setItem(
      "isobar.exec.v1",
      JSON.stringify({
        orders: [],
        mods: [{ time: t0 + 20 * M, ticket: "b2222222", symbol: "XAUUSD", change: "Stop-loss", from: 1995, to: null }],
      }),
    );
    const g = JSON.parse(localStorage.getItem("isobar.guard.v1") ?? "null");
    if (g)
      localStorage.setItem(
        "isobar.guard.v1",
        JSON.stringify({ ...g, rules: { requireStop: true, minRR: 0, maxRiskPct: 0 } }),
      );
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Discipline", level: 1 })).toBeVisible();
  await expect(page.getByTestId("discipline-quickReentry")).toHaveText("1");
  await expect(page.getByTestId("discipline-stopWidened")).toHaveText("1");
  await expect(page.getByTestId("discipline-manualClose")).toHaveText("1");
  await expect(page.getByText("stop at 1995.00 removed")).toBeVisible();
  // Details opens the trade.
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await expect(page.getByTestId("discipline-stopWidened")).toHaveText("1");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBe(0);
    if (process.env.SHOTS) {
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${process.env.SHOTS}/discipline-${width}.png` });
    }
  }
  await page.locator("li", { hasText: "closed by hand" }).getByRole("button", { name: "Details" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});
