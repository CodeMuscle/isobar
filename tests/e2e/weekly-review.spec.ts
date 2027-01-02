import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const DAY = 864e5;

test("the weekly review steps through weeks, shows each one's trades and rules, and keeps notes per week", async ({
  page,
}) => {
  await page.goto(`${LIVE}/weekly-review`);
  await page.evaluate((DAY) => {
    const now = Date.now();
    const t = (id: string, pnl: number, closedAt: number) => ({
      id,
      symbol: "XAUUSD",
      side: 1,
      lots: 0.5,
      entry: 4000,
      stop: 3990,
      target: 4030,
      openedAt: closedAt - 36e5,
      exit: 4000 + pnl / 50,
      pnl,
      closedAt,
      strategy: "Runner: Judas swing",
      origin: "strategy",
    });
    // Two trades on the Wednesday two weeks back (IST), none since.
    const IST = 19_800_000;
    const d = new Date(now + IST);
    d.setUTCHours(0, 0, 0, 0);
    const monday = d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY - IST;
    const at = monday - 14 * DAY + 2 * DAY + 10 * 36e5;
    localStorage.setItem(
      "isobar.desk.v1",
      JSON.stringify({ open: [], closed: [t("w1", 800, at), t("w2", -300, at + 36e5)] }),
    );
    localStorage.removeItem("isobar.week-notes.v1");
  }, DAY);
  await page.reload();

  await expect(page.getByTestId("week-trades")).toContainText("0");
  await expect(page.getByRole("button", { name: "Later week" })).toBeDisabled();
  await page.getByRole("button", { name: "Earlier week" }).click();
  await page.getByRole("button", { name: "Earlier week" }).click();
  await expect(page.getByTestId("week-trades")).toContainText("2");
  await expect(page.getByTestId("week-net")).toContainText("+$500.00");
  await expect(page.getByTestId("week-rules")).toContainText("Entries outside the trade rules");
  await expect(page.getByRole("button", { name: /Details of the buy/ }).first()).toBeVisible();

  await page.getByTestId("week-notes").fill("Judas swing did the work; skip Friday afternoons.");
  await page.getByRole("button", { name: "This week" }).click();
  await expect(page.getByTestId("week-notes")).toHaveValue("");
  await page.getByRole("button", { name: "Earlier week" }).click();
  await page.getByRole("button", { name: "Earlier week" }).click();
  await expect(page.getByTestId("week-notes")).toHaveValue("Judas swing did the work; skip Friday afternoons.");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
