import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("resetting the risk lock clears it and says so", async ({ page }) => {
  await page.goto(`${LIVE}/risk-guard`);
  await page.evaluate(() => {
    const gs = JSON.parse(localStorage.getItem("isobar.guard-state.v1") ?? "null") ?? {
      paused: false,
      stopped: false,
      dayHigh: null,
      peak: null,
    };
    localStorage.setItem(
      "isobar.guard-state.v1",
      JSON.stringify({ ...gs, lock: { reason: "Daily loss limit (test)", at: Date.now() - 6e4 } }),
    );
  });
  await page.reload();
  await expect(page.getByText(/Daily loss limit \(test\)/).first()).toBeVisible();
  await page.getByRole("button", { name: "Reset daily risk lock" }).click();
  await expect(page.getByText("Risk lock reset.")).toBeVisible();
  const lock = await page.evaluate(() => JSON.parse(localStorage.getItem("isobar.guard-state.v1")!).lock);
  expect(lock).toBeNull();
});

test("a tab offers a reload once a newer deployment is live", async ({ page, request }) => {
  const { build } = await (await request.get(`${LIVE}/api/version`)).json();
  test.skip(!build, "Builds outside Vercel carry no build id, so the check is off");
  await page.route("**/api/version", (r) => r.fulfill({ json: { build: `${build}-newer` } }));
  await page.goto(`${LIVE}/`);
  // Coming back into view runs the check, as the two-minute timer does.
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByTestId("version-watch")).toContainText("A new version of Isobar is live.", {
      timeout: 1000,
    });
  }).toPass({ timeout: 20_000 });
});

test("Start fresh clears this device's trades and lock, resets the server runner, and keeps the passphrase", async ({
  page,
}) => {
  const PASS = "e2e passphrase";
  await page.goto(`${LIVE}/config`);
  await page.evaluate((p) => {
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.setItem("isobar.desk.v1", JSON.stringify({ open: [], closed: [] }));
    localStorage.setItem(
      "isobar.guard-state.v1",
      JSON.stringify({ paused: false, stopped: false, dayHigh: null, peak: null, lock: { reason: "old", at: 1 } }),
    );
  }, PASS);
  await page.reload();
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Start fresh" }) });
  await panel.getByRole("button", { name: "Clear this device's data" }).click();
  await Promise.all([page.waitForEvent("load"), panel.getByRole("button", { name: "Yes, clear it" }).click()]);
  const left = await page.evaluate(() => ({
    desk: localStorage.getItem("isobar.desk.v1"),
    gs: localStorage.getItem("isobar.guard-state.v1"),
    pass: localStorage.getItem("isobar.alert-passphrase"),
  }));
  expect(left.pass).toBe(PASS);
  expect(left.gs === null || JSON.parse(left.gs).lock === null).toBe(true);
  expect(left.desk === null || JSON.parse(left.desk).closed.length === 0).toBe(true);
  const server = await page.request.get(`${LIVE}/api/runner`, { headers: { "x-isobar-passphrase": PASS } });
  expect((await server.json()).lock ?? null).toBeNull();
});
