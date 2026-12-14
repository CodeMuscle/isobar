# Market Weather

A dark trading home screen with an IST clock, live cards for XAUUSD, BTCUSD, WTOIL and USTEC, a countdown to the next high-impact release, candlesticks (1m/5m/15m/1H), a paper desk and an IST economic calendar.

Stack: Next.js 16 (App Router), TypeScript, Tailwind v4, shadcn/ui (Radix), lightweight-charts, Zod, Vitest, Playwright.

## How data flows

```
Twelve Data WS / REST ─┐
Coinbase WS (BTC)  ────┼─► MarketHub (one per server process) ─► /api/stream (SSE) ─► every browser tab
Calendar JSON feed ────┘          │ caches + credit budget        /api/candles, /api/calendar
```

- **One upstream connection, fanned out.** Browsers never call providers. The hub opens feeds when the first viewer arrives and closes them `IDLE_SHUTDOWN_SECONDS` after the last one leaves.
- **Shared Twelve Data account.** `CreditLimiter` caps this app at `TWELVEDATA_CREDITS_PER_MINUTE` and `TWELVEDATA_CREDITS_PER_DAY` (set these to this app's share). It also backs off when Twelve Data reports that the account is out of credits (HTTP 429 or `api-credits-left: 0`), which also covers the other app's usage.
- **WebSocket where the plan allows.** `TWELVEDATA_MODE=auto` subscribes over WebSocket, and any symbol the plan refuses falls back to REST polling. The poll interval comes from the budget, and closed markets aren't polled. A symbol the plan doesn't cover at all is shown as "No feed" and never retried.
- **Candles** are cached per symbol and timeframe, with concurrent requests merged. Live ticks update the last bar on the server and in the browser.
- **Honest states.** Every widget shows Live, Delayed, Closed, Stale, Disconnected or No feed. There are no placeholder numbers.
- **Secrets.** The API key is read on the server only. REST calls send it in a header. The WebSocket needs it in its URL, which is never logged.

## Run

```bash
cp .env.example .env.local   # add TWELVEDATA_API_KEY
npm install
npm run dev                  # or: npm run build && npm start
```

It needs a **long-running Node server** (Docker, Fly.io, Railway, Render, a VM), because the hub holds open connections. Serverless functions won't work. On SIGTERM it closes the SSE streams, so browsers reconnect to the new instance.

```bash
docker build -t market-weather .
docker run -p 3000:3000 --env-file .env.local market-weather
```

Run a single instance, or one per region. Each instance holds its own upstream connections and credit budget.

## Test

```bash
npm test            # unit (Vitest)
npm run build && npm run test:e2e   # Playwright against a local mock of every upstream
```

`GET /api/health` returns feed transports, the REST poll interval and credit usage. It contains no secrets.

## Calendar source

The default is the free Forex Factory weekly JSON export (`nfs.faireconomy.media`). It is unofficial, updates roughly hourly, and **has no actual figures**, so the Actual column shows "–". A paid source with actuals can be added behind the same interface in `src/server/calendar/`.
