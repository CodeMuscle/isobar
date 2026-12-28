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
