import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const PASS = "e2e passphrase";

test("the sidebar collapses to icons with tooltips, and remembers it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${LIVE}/`);
  await page.evaluate(() => localStorage.removeItem("isobar.ui.v1"));
  await page.reload();
  const aside = page.locator("#sidebar");
  expect((await aside.boundingBox())!.width).toBeGreaterThan(200);
  await page.getByRole("button", { name: "Collapse navigation to icons" }).click();
  await expect.poll(async () => (await aside.boundingBox())!.width).toBeLessThan(100);
  // Every page is still reachable, by name, and hovering shows the name.
  const link = aside.getByRole("link", { name: "Trade journal" });
  await expect(link).toBeVisible();
  await link.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await link.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Trade journal");
  await page.reload();
  await expect.poll(async () => (await aside.boundingBox())!.width).toBeLessThan(100);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Expand navigation" }).click();
  await expect.poll(async () => (await aside.boundingBox())!.width).toBeGreaterThan(200);
});

test("a trade opens its own AI conversation, which starts with a summary and is kept", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${LIVE}/journal`);
  await page.evaluate((p) => {
    const now = Date.now();
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.removeItem("isobar.chats.v1");
    localStorage.setItem(
      "isobar.desk.v1",
      JSON.stringify({
        open: [],
        closed: [
          {
            id: "trade-one",
            symbol: "XAUUSD",
            side: 1,
            lots: 0.5,
            entry: 3600,
            stop: 3590,
            target: 3620,
            openedAt: now - 2 * 3600_000,
            strategy: "Test strategy",
            origin: "strategy",
            exit: 3620,
            pnl: 1000,
            closedAt: now - 3600_000,
            reason: "target",
          },
        ],
      }),
    );
  }, PASS);
  await page.reload();
  await page.getByRole("button", { name: "Details" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Closed, target hit")).toBeVisible();
  await expect(dialog.getByText("+$1,000.00").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Summarise this trade" }).click();
  await expect(dialog.getByText("Recorded: a buy of XAUUSD at 3600, closed.")).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText("This trade", { exact: true })).toBeVisible();

  // The conversation is filed under trades in the AI agent's history, linked back to the trade.
  await page.keyboard.press("Escape");
  await page.goto(`${LIVE}/agent`);
  await page.getByRole("button", { name: "Trades", exact: true }).click();
  await page.getByRole("button", { name: /Buy XAUUSD at 3,600/ }).click();
  await expect(page.getByText("Recorded: a buy of XAUUSD at 3600, closed.")).toBeVisible();
  await page.getByRole("button", { name: "Open trade" }).click();
  await expect(page.getByRole("dialog").getByText("Closed, target hit")).toBeVisible();
});

test("the floating assistant opens and closes, and its question pill waits for a pause", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`${LIVE}/`);
  await page.evaluate((p) => {
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.removeItem("isobar.chats.v1");
    localStorage.removeItem("isobar.assistant.v1");
  }, PASS);
  await page.reload();
  const launcher = page.getByRole("button", { name: "Open AI assistant" });
  await expect(launcher).toBeVisible();
  // A click starts the three-second pause; the pill shows only after it.
  await page.mouse.click(5, 300);
  await page.waitForTimeout(1000);
  await expect(page.getByRole("button", { name: "Dismiss suggestion" })).toHaveCount(0);
  const pill = page.getByRole("button", { name: "Dismiss suggestion" });
  await expect(pill).toBeVisible({ timeout: 5000 });
  const ask = await pill.locator("xpath=preceding-sibling::button").innerText();
  await pill.locator("xpath=preceding-sibling::button").click();
  const panel = page.getByRole("dialog", { name: "AI assistant" });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(ask)).toBeVisible();
  await expect(panel.getByText("Gold is trading around")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Close AI assistant" }).click();
  await expect(panel).toHaveCount(0);
  // The pill does not come straight back.
  await page.mouse.click(5, 300);
  await page.waitForTimeout(4000);
  await expect(page.getByRole("button", { name: "Dismiss suggestion" })).toHaveCount(0);
});

test("the assistant and a trade's detail fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`${LIVE}/`);
  await page.evaluate((p) => localStorage.setItem("isobar.alert-passphrase", p), PASS);
  await page.reload();
  await page.getByRole("button", { name: "Open AI assistant" }).click();
  await expect(page.getByRole("dialog", { name: "AI assistant" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a system conversation shows its steps while it works, then answers from health and activity", async ({
  page,
}) => {
  await page.goto(`${LIVE}/agent`);
  await page.evaluate((p) => {
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.removeItem("isobar.chats.v1");
    localStorage.setItem(
      "isobar.exec.v1",
      JSON.stringify({
        orders: [
          {
            id: "o1",
            time: Date.now() - 60_000,
            ticket: "—",
            symbol: "XAUUSD",
            side: 1,
            kind: "open",
            lots: 0.5,
            requested: 4000,
            fill: null,
            spread: null,
            quoteAgeMs: null,
            status: "rejected",
            note: "Reward-to-risk rule failed: About 1:1.3",
          },
        ],
        mods: [],
      }),
    );
  }, PASS);
  await page.reload();
  await page.getByRole("button", { name: "System check" }).click();
  await page.getByRole("button", { name: "Is everything running properly right now?" }).click();
  const working = page.getByTestId("agent-working");
  await expect(working).toContainText("is checking", { timeout: 15_000 });
  await expect(working.getByText("System health")).toBeVisible();
  // The answer appears word by word before it is complete.
  const writing = page.getByTestId("agent-writing");
  await expect(writing).toContainText("Recorded:", { timeout: 15_000 });
  await expect(writing).toContainText("is writing…");
  await expect(writing).not.toContainText("Last refused order");
  await expect(page.getByText(/Recorded: the gold feed is \*?\*?live/)).toBeVisible({ timeout: 15_000 });
  await expect(writing).toHaveCount(0);
  await expect(page.getByText("Last refused order: Reward-to-risk rule failed: About 1:1.3")).toBeVisible();
  await expect(working).toHaveCount(0);
  // Filed under System, titled from the question.
  await page.getByRole("button", { name: "System", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Conversations" })).toContainText(
    "Is everything running properly right now?",
  );
});
