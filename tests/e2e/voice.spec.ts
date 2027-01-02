import { expect, test } from "@playwright/test";

const LIVE = "http://127.0.0.1:3100";
const PASS = "e2e passphrase";

/**
 * A stand-in for the browser's speech recognition: each start() takes the next phrase from window.__say,
 * shows it as interim words, then gives it as the final result.
 */
const fakeSpeech = () => {
  const w = window as unknown as {
    __say: string[];
    __starts: number;
    SpeechRecognition: unknown;
    webkitSpeechRecognition: unknown;
  };
  w.__say = [];
  w.__starts = 0;
  class Fake {
    onresult: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    lang = "";
    continuous = false;
    interimResults = false;
    private live = true;
    start() {
      w.__starts++;
      this.live = true;
      const res = (isFinal: boolean, t: string) =>
        Object.assign([{ transcript: t }], { isFinal }) as unknown as { isFinal: boolean };
      // Waits for a phrase, as a microphone would; then ends, as the browser does after a pause.
      const hear = () => {
        if (!this.live) return;
        const phrase = w.__say.shift();
        if (!phrase) return void setTimeout(hear, 100);
        this.onresult?.({ resultIndex: 0, results: [res(false, phrase.slice(0, 6))] });
        setTimeout(() => {
          if (!this.live) return;
          this.onresult?.({ resultIndex: 0, results: [res(true, phrase)] });
          this.live = false;
          this.onend?.();
        }, 100);
      };
      setTimeout(hear, 50);
    }
    stop() {
      if (!this.live) return;
      this.live = false;
      this.onend?.();
    }
    abort() {
      this.stop();
    }
  }
  w.SpeechRecognition = w.webkitSpeechRecognition = Fake;
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(fakeSpeech);
  await page.goto(`${LIVE}/`);
  await page.evaluate((p) => {
    localStorage.setItem("isobar.alert-passphrase", p);
    localStorage.removeItem("isobar.agent.v1");
    localStorage.removeItem("isobar.voice.v1");
  }, PASS);
  await page.reload();
});

test("Alt+V opens the assistant listening, and a spoken page name opens that page without the AI", async ({ page }) => {
  await page.evaluate(() => (window as unknown as { __say: string[] }).__say.push("open positions"));
  // The shortcut is attached once the page has checked for speech recognition.
  await expect(page.getByRole("button", { name: "Open AI assistant" })).toHaveAttribute("aria-keyshortcuts", "Alt+V");
  await page.keyboard.press("Alt+KeyV");
  await expect(page.getByRole("dialog", { name: "AI assistant" })).toBeVisible();
  await expect(page).toHaveURL(/\/positions$/);
  await expect(page.getByTestId("voice-status")).toContainText("Opening Open positions");
});

test("the mic sends a spoken question to the agent straight away, and 'light mode' needs no AI", async ({ page }) => {
  await page.getByRole("button", { name: "Open AI assistant" }).click();
  const dialog = page.getByRole("dialog", { name: "AI assistant" });
  await page.evaluate(() => (window as unknown as { __say: string[] }).__say.push("Suggest a trade on gold"));
  await dialog.getByTestId("mic").click();
  await expect(dialog.getByText("Gold is trading around")).toBeVisible({ timeout: 20_000 });
  // A trade still waits for the owner's OK.
  await expect(dialog.getByText("Needs your OK")).toBeVisible();

  await page.evaluate(() => (window as unknown as { __say: string[] }).__say.push("light mode"));
  await dialog.getByTestId("mic").click();
  await expect(page.locator("html")).toHaveClass(/light/);
});

test("'Hey Isobar' listening is off until turned on, and then wakes the assistant", async ({ page }) => {
  expect(await page.evaluate(() => (window as unknown as { __starts: number }).__starts)).toBe(0);
  await page.getByRole("button", { name: "Open AI assistant" }).click();
  await page.evaluate(() => (window as unknown as { __say: string[] }).__say.push("hey isobar, new chat"));
  await page.getByTestId("wake-toggle").check();
  await page.getByRole("button", { name: "Close AI assistant" }).click();
  await page.evaluate(() => (window as unknown as { __say: string[] }).__say.push("Hey Isobar, go to the journal"));
  await expect(page).toHaveURL(/\/journal$/, { timeout: 5000 });
});
