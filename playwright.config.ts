import { defineConfig } from "@playwright/test";

const MOCK = "http://127.0.0.1:4010";

/**
 * Two app servers from one build:
 *  - :3100 wired to the local upstream mock (live path end to end)
 *  - :3101 with no keys, unreachable feeds and a failing calendar (every degraded state)
 * Run `npm run build` first.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  fullyParallel: false,
  reporter: process.env.CI ? "github" : "list",
  use: { trace: "off" },
  webServer: [
    {
      command: "node tests/e2e/mock/upstream.mjs",
      url: `${MOCK}/ff/thisweek.json`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "PORT=3100 HOSTNAME=127.0.0.1 node .next/standalone/server.js",
      url: "http://127.0.0.1:3100/api/health",
      reuseExistingServer: !process.env.CI,
      env: {
        TWELVEDATA_API_KEY: "test-key",
        TWELVEDATA_MODE: "auto",
        TWELVEDATA_REST_URL: `${MOCK}/td/`,
        TWELVEDATA_WS_URL: "ws://127.0.0.1:4010/tdws",
        TWELVEDATA_CREDITS_PER_MINUTE: "60",
        TWELVEDATA_CREDITS_PER_DAY: "0",
        COINBASE_WS_URL: "ws://127.0.0.1:4010/cbws",
        COINBASE_REST_URL: `${MOCK}/cb/`,
        CALENDAR_FF_URLS: `${MOCK}/ff/thisweek.json`,
        BIQUOTE_URL: `${MOCK}/bq`,
        FINNHUB_API_KEY: "test-fh",
        FINNHUB_REST_URL: `${MOCK}/fh`,
        // Short, so the suite sees the planned reconnect a serverless host needs.
        STREAM_ROTATE_SECONDS: "5",
        ISOBAR_PASSPHRASE: "e2e passphrase",
        RUNNER_TICK_SECRET: "e2e tick",
        KV_DRIVER: "memory",
        GEMINI_API_KEY: "test-gemini",
        GEMINI_API_URL: `${MOCK}/gm`,
        GROQ_API_KEY: "test-groq",
        GROQ_API_URL: `${MOCK}/groq`,
        TELEGRAM_BOT_TOKEN: "test-bot",
        TELEGRAM_CHAT_ID: "42",
        TELEGRAM_API_URL: `${MOCK}/tg`,
        GITHUB_REPO: "acme/isobar",
        GITHUB_API_URL: `${MOCK}/gh`,
      },
    },
    {
      command: "PORT=3101 HOSTNAME=127.0.0.1 node .next/standalone/server.js",
      url: "http://127.0.0.1:3101/api/health",
      reuseExistingServer: !process.env.CI,
      env: {
        TWELVEDATA_API_KEY: "",
        FEED_SOURCE: "twelvedata",
        FINNHUB_API_KEY: "",
        COINBASE_WS_URL: "ws://127.0.0.1:9/nothing",
        COINBASE_REST_URL: "http://127.0.0.1:9/",
        CALENDAR_FF_URLS: `${MOCK}/ff/down.json`,
      },
    },
  ],
});
