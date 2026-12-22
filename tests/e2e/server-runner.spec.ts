import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

test("the runner tick needs its secret", async ({ request }) => {
  expect((await request.post(`${LIVE}/api/runner/tick`)).status()).toBe(401);
  expect((await request.post(`${LIVE}/api/runner/tick`, { headers: { Authorization: "Bearer wrong" } })).status()).toBe(
    401,
  );
  const ok = await request.post(`${LIVE}/api/runner/tick`, { headers: { Authorization: "Bearer e2e tick" } });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toMatchObject({ ok: true });
  // The owner's view needs the passphrase.
  expect((await request.get(`${LIVE}/api/runner`)).status()).toBe(401);
});

test("switching the runner to the server sends its settings and shows the server's checks", async ({
  page,
  request,
}) => {
  await page.goto(`${LIVE}/strategy-report`);
  await page.evaluate(() => localStorage.setItem("isobar.alert-passphrase", "e2e passphrase"));
  await page.reload();
  await page.getByRole("button", { name: "Server, always on" }).click();
  await expect(page.getByText(/Settings sent:/)).toBeVisible();
  await expect(page.getByText(/Settings sent: just now/)).toBeVisible({ timeout: 10_000 });

  const tick = await request.post(`${LIVE}/api/runner/tick`, { headers: { Authorization: "Bearer e2e tick" } });
  expect(await tick.json()).toMatchObject({ ok: true, on: true });
  await page.getByRole("button", { name: "Send settings and fetch trades now" }).click();
  await expect(page.getByText(/checks so far/)).toBeVisible();
  const where = await page.evaluate(() => JSON.parse(localStorage.getItem("isobar.runner.v1")!).where);
  expect(where).toBe("server");

  // Back to the browser: the server is told to stop opening trades.
  await page.getByRole("button", { name: "This browser" }).click();
  const view = await page.evaluate(async () => {
    const r = await fetch("/api/runner", { headers: { "x-isobar-passphrase": "e2e passphrase" } });
    return r.json();
  });
  expect(view.on).toBe(false);
});
