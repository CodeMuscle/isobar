import { expect, test, type Page } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

const alerts = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("isobar.price-alerts.v1") ?? "[]") as {
        id: string;
        price: number;
        direction: string;
        symbol: string;
        firedAt?: number;
      }[],
  );

test("a price alert is set by tapping the chart, moved by dragging its handle, and removed with ×", async ({
  page,
}) => {
  await page.goto(`${LIVE}/positions`);
  await page.evaluate(() => {
    localStorage.removeItem("isobar.price-alerts.v1");
    localStorage.setItem("isobar.desk.v1", JSON.stringify({ open: [], closed: [] }));
  });
  await page.reload();
  const overlay = page.getByTestId("alert-overlay");
  await expect(overlay).toBeVisible();

  // Arm, then tap high on the chart: an alert for a rise, above the price.
  await overlay.getByTestId("alert-arm").click();
  await expect(overlay.getByRole("status")).toContainText("Tap the chart");
  const box = (await overlay.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.15);
  await expect.poll(async () => (await alerts(page)).length).toBe(1);
  const [a] = await alerts(page);
  expect(a).toMatchObject({ symbol: "XAUUSD", direction: "above" });
  await expect(overlay.getByRole("status")).toContainText("Alert set");
  const handle = overlay.getByTestId("alert-handle");
  await expect(handle).toBeVisible();

  // Drag the handle well down, below the price: it now waits for a fall.
  const hb = (await handle.getByRole("button").first().boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, box.y + box.height * 0.85, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await alerts(page))[0].price).toBeLessThan(a.price);
  expect((await alerts(page))[0].direction).toBe("below");

  // Arrow keys nudge it.
  const before = (await alerts(page))[0].price;
  await handle.getByRole("button").first().focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await alerts(page))[0].price).toBeCloseTo(before + 0.1, 5);

  await handle.getByTestId("alert-remove").click();
  await expect.poll(async () => (await alerts(page)).length).toBe(0);
  await expect(handle).toHaveCount(0);
});

test("alerts set elsewhere (by the agent or the Alert center) show on the Gold charts page too", async ({ page }) => {
  await page.goto(`${LIVE}/gold-charts`);
  await page.evaluate(() =>
    localStorage.setItem(
      "isobar.price-alerts.v1",
      JSON.stringify([{ id: "x1", symbol: "XAUUSD", direction: "above", price: 4190, createdAt: Date.now() }]),
    ),
  );
  await page.reload();
  await expect(page.getByTestId("alert-handle").first()).toContainText("4,190.00");
});
