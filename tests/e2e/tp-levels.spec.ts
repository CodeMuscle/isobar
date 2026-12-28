import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("Positions shows TP1, TP2 and TP3 for an open trade, marking those reached", async ({ page }) => {
  await page.goto(`${LIVE}/positions`);
  await page.evaluate(() => {
    const pos = {
      id: "tp-test-1",
      symbol: "XAUUSD",
      side: 1,
      lots: 0.5,
      entry: 3600,
      stop: 1000,
      target: 9000,
      openedAt: Date.now() - 6e5,
      strategy: "Turtle 55/20 breakout",
      origin: "strategy",
      // Far from any test price, so the paper engine leaves it open.
      tps: [6200, 8800, 9000],
      tpHit: 1,
    };
    localStorage.setItem("isobar.desk.v1", JSON.stringify({ open: [pos], closed: [] }));
  });
  await page.reload();
  const cell = page.getByRole("row").filter({ hasText: "tp-test-" }).getByTestId("tp-levels");
  await expect(cell).toContainText("TP1");
  await expect(cell).toContainText("6,200.00");
  await expect(cell).toContainText("8,800.00");
  await expect(cell).toContainText("9,000.00");
  await expect(cell.getByText("(reached)")).toHaveCount(1);
});
