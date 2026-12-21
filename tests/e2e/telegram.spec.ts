import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const MOCK = "http://127.0.0.1:4010";
const PASS = "e2e passphrase";

const sent = async (request: import("@playwright/test").APIRequestContext) =>
  (await (await request.get(`${MOCK}/tg/sent`)).json()) as string[];

test("the Alert center tests the bot, and lets the owner choose what goes to Telegram", async ({ page, request }) => {
  await page.goto(`${LIVE}/alerts`);
  await page.evaluate((p) => localStorage.setItem("isobar.alert-passphrase", p), PASS);
  await page.reload();
  await expect(page.getByText("bot connected")).toBeVisible();
  await page.getByRole("button", { name: "Send a test message" }).click();
  await expect(page.getByText("Sent. Check your Telegram chat.")).toBeVisible();
  const test = (await sent(request)).find((t) => t.includes("TEST ALERT"));
  expect(test).toContain("Event: Connection test from the Alert center");
  expect(test).toMatch(/Time: .+ IST/);

  await page.getByRole("checkbox", { name: "Send new alerts to Telegram" }).check();
  await expect(page.getByLabel("How urgent")).toBeVisible();
  await page.getByLabel("How urgent").selectOption("critical");
  await page.getByRole("checkbox", { name: "Trade lifecycle" }).uncheck();
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem("isobar.alerts.v1")!).settings);
  expect(s.tgMin).toBe("critical");
  expect(s.tgCats).not.toContain("lifecycle");
});

test("the same problem goes to Telegram once in the quiet window", async ({ request }) => {
  const key = `e2e-${Date.now()}`;
  const event = {
    category: "execution",
    severity: "critical",
    title: `Dedup check ${key}`,
    fields: [["Event", "Order rejected"]],
    time: Date.now(),
    key,
  };
  for (let i = 0; i < 3; i++) {
    const res = await request.post(`${LIVE}/api/alerts/telegram`, {
      headers: { "x-isobar-passphrase": PASS },
      data: { event },
    });
    expect(res.ok()).toBe(true);
  }
  expect((await sent(request)).filter((t) => t.includes(key.toUpperCase()))).toHaveLength(1);
  const status = await (await request.get(`${LIVE}/api/alerts/telegram`)).json();
  expect(
    status.recent
      .filter((d: { title: string; status: string }) => d.title === event.title)
      .map((d: { status: string }) => d.status),
  ).toEqual(["suppressed", "suppressed", "sent"]);
  // Nothing secret comes back.
  expect(JSON.stringify(status)).not.toContain("test-bot");
});
