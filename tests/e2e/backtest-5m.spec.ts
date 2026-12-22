import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("a 5M-entry strategy offers to switch the backtest to 5M", async ({ page }) => {
  await page.goto(`${LIVE}/backtest`);
  await page
    .getByRole("combobox", { name: "Strategy", exact: true })
    .selectOption({ label: "Liquidity Sweep + MSS v1" });
  const tf = page.getByRole("group", { name: "Timeframe" });
  await tf.getByRole("button", { name: "1H" }).click();
  const note = page.getByTestId("bt-entry-tf");
  await expect(note).toContainText("enters on 5M bars, so on 1H it finds no entries");
  await note.getByRole("button", { name: "Use 5M" }).click();
  await expect(tf.getByRole("button", { name: "5M", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(note).toHaveCount(0);
  await expect(page.getByText(/on 5M \(/)).toBeVisible({ timeout: 20_000 });
});
