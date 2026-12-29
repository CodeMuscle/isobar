import { expect, test, type Page } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";

// The mock gold price stays within about $5 of 4171, so these levels are never hit.
const seed = (page: Page) =>
  page.evaluate(() => {
    const pos = {
      id: "chart-trade-1",
      symbol: "XAUUSD",
      side: 1,
      lots: 0.5,
      entry: 4160,
      stop: 4140,
      target: 4200,
      openedAt: Date.now() - 6e5,
      strategy: "Daily breakout swing",
      origin: "strategy",
    };
    localStorage.setItem("isobar.desk.v1", JSON.stringify({ open: [pos], closed: [] }));
  });
// The browser runner may open its own trades on the mock prices: pick the seeded one.
const ours = (page: Page) => page.getByTestId("live-trade").filter({ hasText: "Daily breakout swing" });
const pick = async (page: Page) => {
  if ((await ours(page).getAttribute("data-selected")) === null) await ours(page).getByRole("button").first().click();
  await expect(ours(page)).toHaveAttribute("data-selected", "true");
};
const desk = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("isobar.desk.v1") ?? "{}") as {
        open: { id: string; stop: number; lots: number; editedAt?: number }[];
        closed: { id: string; lots: number; note?: string }[];
      },
  );

test("open trades show on the chart and in Live trades, and a dragged stop moves only once confirmed", async ({
  page,
}) => {
  await page.goto(`${LIVE}/positions`);
  await seed(page);
  await page.reload();

  const card = ours(page);
  await expect(card).toBeVisible();
  await expect(card).toContainText("R:R 1:2.00");
  await expect(card).toContainText(/Risk \$1,000\.00/);
  await expect(page.getByTestId("trade-label").first()).toBeVisible();

  // The browser runner trades the mock prices too; its toasts can sit over the chart's right edge.
  await page.addStyleTag({ content: "[data-testid=toasts]{display:none!important}" });
  // Picked in the list, the trade gets a stop handle on the chart.
  await pick(page);
  const handle = page.getByTestId("handle-stop");
  await expect(handle).toBeVisible();
  // As mock gold drifts, the stop can sit below the fold.
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();

  const confirm = page.getByTestId("move-confirm");
  await expect(confirm).toContainText("Move the stop-loss");
  const mine = async () => (await desk(page)).open.find((p) => p.id === "chart-trade-1")!;
  expect((await mine()).stop).toBe(4140);
  await confirm.getByRole("button", { name: "Save" }).click();
  await expect(confirm).toBeHidden();
  const after = await mine();
  expect(after.stop).toBeLessThan(4140);
  expect(after.editedAt).toBeGreaterThan(0);
});

test("Live trades closes half, then the rest, each after a clear step", async ({ page }) => {
  await page.goto(`${LIVE}/chart-desk`);
  await seed(page);
  await page.reload();
  await pick(page);

  const actions = ours(page).getByTestId("trade-actions");
  await actions.getByRole("button", { name: "Close half" }).click();
  await expect(ours(page)).toContainText("0.25 lot");
  let d = await desk(page);
  expect(d.open.find((p) => p.id === "chart-trade-1")!.lots).toBe(0.25);
  expect(d.closed.find((c) => c.id.startsWith("chart-trade-1~"))).toMatchObject({
    lots: 0.25,
    note: "Half of chart-tr closed by hand",
  });

  // A stop on the wrong side of the price is refused.
  await actions.getByRole("button", { name: "Edit SL / TP" }).click();
  await actions.getByLabel("Stop-loss").fill("4190");
  await actions.getByRole("button", { name: "Save" }).click();
  await expect(actions.getByRole("alert")).toContainText("Stop must be below");

  await actions.getByRole("button", { name: "Cancel" }).click();
  await actions.getByRole("button", { name: "Close", exact: true }).click();
  await actions.getByRole("button", { name: /Yes, close at/ }).click();
  await expect(ours(page)).toHaveCount(0);
  d = await desk(page);
  expect(d.open.some((p) => p.id === "chart-trade-1")).toBe(false);
});

test("Gold charts lists the open trades beside the chart and draws them on it", async ({ page }) => {
  await page.goto(`${LIVE}/gold-charts`);
  await seed(page);
  await page.reload();
  await expect(ours(page)).toBeVisible();
  await expect(page.getByTestId("trade-label").first()).toBeVisible();
  await pick(page);
  await expect(page.getByTestId("handle-target")).toBeVisible();
});

test("on a phone, an alert sits along the bottom edge, clear of the chat button, and a tap dismisses it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto(`${LIVE}/chart-desk`);
  await seed(page);
  await page.reload();
  await pick(page);
  await ours(page).getByTestId("trade-actions").getByRole("button", { name: "Close half" }).click();
  const toast = page.getByTestId("toasts").getByRole("button").filter({ hasText: "half" });
  await expect(toast).toBeVisible();
  const b = (await toast.boundingBox())!;
  expect(b.y + b.height).toBeGreaterThan(664 - 40);
  expect(b.x + b.width).toBeLessThanOrEqual(390 - 60);
  await toast.click();
  await expect(toast).toBeHidden();
});
