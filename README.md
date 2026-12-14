<div align="center">

# Isobar

**Market pressure at a glance. A one-screen market dashboard in IST: live prices, a countdown to the next high-impact release, candles, a paper desk and the economic calendar.**

[![CI](https://github.com/CodeMuscle/isobar/actions/workflows/ci.yml/badge.svg)](https://github.com/CodeMuscle/isobar/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss&logoColor=white)
![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?logo=nodedotjs&logoColor=white)

<img src="docs/screenshot.png" alt="Isobar dashboard: IST clock, four price cards, next-release countdown, candlestick chart, paper desk and economic calendar" width="100%">

<sub>UI preview rendered against the project's test mock. The numbers in the image are not market data.</sub>

</div>

> _Isobar_ (n.): a line on a weather map joining places of equal pressure. The app is built the same way: one screen showing where the pressure is building before the next release lands.

---

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Data sources](#data-sources)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Running on the Twelve Data free plan](#running-on-the-twelve-data-free-plan)
- [Deployment](#deployment)
- [HTTP API](#http-api)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Disclaimer](#disclaimer)

## Features

| Widget           | What it shows                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Header**       | Live IST clock and cards for **XAUUSD**, **BTCUSD**, **WTOIL** and **USTEC**: price, change versus previous close (24h for BTC), and feed status.              |
| **Next release** | Countdown to the next high-impact release, with forecast, previous and a "higher/lower than forecast" reaction guide. Releases at the same minute are grouped. |
| **Chart**        | Candlesticks for any symbol at 1m, 5m, 15m or 1H, with an OHLC readout on hover. Live ticks update the last bar. Times are shown in IST.                       |
| **Paper desk**   | Open long or short paper trades at the live price, with optional stop and target. Shows floating and booked P&L for the IST day. Stored only in your browser.  |
| **Calendar**     | Upcoming and past releases grouped by IST day, with impact level and the next high-impact row highlighted.                                                     |

**Every widget states its data status.** Each one shows `Live`, `Delayed`, `Closed`, `Stale`, `Disconnected` or `No feed`. When data is missing or old, the widget says so; it never fills the gap with sample or simulated numbers.

## How it works

```mermaid
flowchart LR
  subgraph Upstream
    TDWS[Twelve Data<br/>WebSocket]
    TDREST[Twelve Data<br/>REST]
    CB[Coinbase<br/>WebSocket + REST]
    FF[Calendar feed<br/>JSON]
  end
  subgraph Server["Next.js server (one long-running Node process)"]
    HUB[MarketHub<br/>single upstream connection<br/>credit limiter · caches]
    CAL[Calendar service<br/>cache]
    SSE["/api/stream (SSE)"]
    CANDLES["/api/candles"]
    CALAPI["/api/calendar"]
  end
  TDWS --> HUB
  TDREST --> HUB
  CB --> HUB
  FF --> CAL
  HUB --> SSE
  HUB --> CANDLES
  CAL --> CALAPI
  SSE --> B1[Browser tab]
  SSE --> B2[Browser tab]
  CANDLES --> B1
  CALAPI --> B1
```

- **One upstream connection, fanned out.** Browsers never call a data provider. One `MarketHub` per server process holds the provider connections and pushes updates to every open tab over Server-Sent Events. Ten open tabs use the same number of upstream credits as one.
- **On-demand.** Feeds open when the first viewer connects and close `IDLE_SHUTDOWN_SECONDS` after the last one leaves, so no credits are spent while nobody is watching.
- **WebSocket where the plan allows, REST otherwise.** In `auto` mode the hub subscribes over the Twelve Data WebSocket. Any symbol the plan refuses moves to REST polling at an interval worked out from the credit budget.
- **Built for a shared API key.** `CreditLimiter` caps this app at its configured share per minute and per UTC day. It also pauses when Twelve Data reports that the account has no credits left (HTTP `429` or `api-credits-left: 0`), so usage by another app on the same key is respected too.
- **Spends credits only where they change something.** Quotes load first, so closed markets aren't polled. Symbols the plan doesn't cover are marked `No feed` and never requested again. Concurrent candle requests are merged into one upstream call and cached per symbol and timeframe.
- **Recovers on its own.** Upstream sockets reconnect with jittered exponential backoff, a connect timeout and a silence watchdog. In the browser, a watchdog on server pings marks the page `Disconnected` within seconds of losing the server.
- **Deploys cleanly.** On `SIGTERM` the server ends every SSE stream so browsers reconnect to the new instance and the old process can exit.

## Data sources

| Data                                         | Source                                                                               | Cost                | Notes                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------ |
| XAUUSD, WTOIL, USTEC prices and candles      | [Twelve Data](https://twelvedata.com)                                                | Your plan's credits | Symbols are configurable. See [plan coverage](#running-on-the-twelve-data-free-plan).                        |
| BTCUSD prices and candles                    | [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/docs/welcome) public feed | Free, no key        | Set `BTC_SOURCE=twelvedata` to use Twelve Data instead.                                                      |
| Economic calendar and next-release countdown | Forex Factory weekly export (`nfs.faireconomy.media`)                                | Free, no key        | Unofficial, refreshed about hourly, **no actual figures**. Cached server-side for 15 minutes to stay polite. |

**Why this calendar source:** It's the only free, keyless feed with the schedule, impact, forecast and previous figures this dashboard needs. Paid APIs (Financial Modeling Prep, Trading Economics, Finnhub premium) add actual figures. The calendar code sits behind a small provider interface in `src/server/calendar/`, so switching to one of them is one file.

## Quick start

Prerequisites: **Node.js 22+** and a Twelve Data API key (the free plan works).

```bash
git clone https://github.com/CodeMuscle/isobar.git
cd isobar
npm install
cp .env.example .env.local      # then set TWELVEDATA_API_KEY
npm run dev                     # http://localhost:3000
```

Production build:

```bash
npm run build
npm start                       # runs the standalone server on $PORT (default 3000)
```

Without a key the app still runs. Bitcoin and the calendar work, and the Twelve Data cards show `No feed`.

## Configuration

All variables are read **on the server only** and validated at startup with Zod (`src/server/env.ts`). None of them is sent to the browser.

| Variable                                                                           | Default               | Purpose                                                                                            |
| ---------------------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------- |
| `TWELVEDATA_API_KEY`                                                               | —                     | Twelve Data API key. When it's missing, the Twelve Data cards show `No feed`.                      |
| `TWELVEDATA_MODE`                                                                  | `auto`                | `auto` tries the WebSocket and falls back to REST per symbol. `ws` and `rest` force one transport. |
| `TWELVEDATA_CREDITS_PER_MINUTE`                                                    | `4`                   | This app's share of the account's per-minute credits.                                              |
| `TWELVEDATA_CREDITS_PER_DAY`                                                       | `400`                 | This app's share of the daily credits. `0` means no daily cap (paid plans).                        |
| `TWELVEDATA_MIN_POLL_SECONDS`                                                      | `15`                  | Fastest REST price poll, however large the budget.                                                 |
| `TD_SYMBOL_XAUUSD`                                                                 | `XAU/USD`             | Twelve Data symbol behind the XAUUSD card.                                                         |
| `TD_SYMBOL_WTOIL`                                                                  | `WTI/USD`             | Symbol behind the WTOIL card.                                                                      |
| `TD_SYMBOL_USTEC`                                                                  | `NDX`                 | Symbol behind the USTEC card.                                                                      |
| `TD_SYMBOL_BTCUSD`                                                                 | `BTC/USD`             | Used only when `BTC_SOURCE=twelvedata`.                                                            |
| `BTC_SOURCE`                                                                       | `coinbase`            | `coinbase` (free stream) or `twelvedata`.                                                          |
| `COINBASE_PRODUCT`                                                                 | `BTC-USD`             | Coinbase product ID.                                                                               |
| `CALENDAR_PROVIDER`                                                                | `forexfactory`        | Calendar source.                                                                                   |
| `CALENDAR_FF_URLS`                                                                 | this week + next week | Comma-separated feed URLs. The first is required; later ones may not be published yet.             |
| `CALENDAR_REFRESH_SECONDS`                                                         | `900`                 | How often the server refetches the calendar.                                                       |
| `IDLE_SHUTDOWN_SECONDS`                                                            | `300`                 | How long after the last viewer leaves before upstream feeds close.                                 |
| `LOG_LEVEL`                                                                        | `info`                | `debug`, `info`, `warn` or `error`. Logs are JSON lines.                                           |
| `TWELVEDATA_REST_URL`, `TWELVEDATA_WS_URL`, `COINBASE_REST_URL`, `COINBASE_WS_URL` | provider URLs         | Overridable for tests and proxies.                                                                 |

## Running on the Twelve Data free plan

The free **Basic** plan allows **8 credits per minute and 800 per day across the whole account**, and is licensed for **non-commercial** use. With the default share (4/min, 400/day) this app leaves half for any other app on the same key.

| Card   | Default symbol | On Basic                            | What you'll see                                                                                                 |
| ------ | -------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| XAUUSD | `XAU/USD`      | Forex: covered                      | `Live` if the symbol is in Twelve Data's WebSocket trial set, otherwise `Delayed` (see the polling maths below) |
| BTCUSD | Coinbase       | No Twelve Data credits used         | `Live`                                                                                                          |
| WTOIL  | `WTI/USD`      | Commodities need **Grow or higher** | `No feed: Not on this Twelve Data plan`                                                                         |
| USTEC  | `NDX`          | Indices need a paid plan            | `No feed: Not on this Twelve Data plan`                                                                         |

**REST polling maths.** Price polling gets 60% of the daily share and the rest goes to quotes and candles. With one symbol polled and a 400-credit share, that is 240 polls a day, or about **every 6 minutes**. Each card shows how old its price is. The interval is logged at startup and reported by `/api/health`.

To see live prices on every card, upgrade the plan and raise `TWELVEDATA_CREDITS_PER_MINUTE` and `TWELVEDATA_CREDITS_PER_DAY` (set the daily share to `0` if the plan has no daily cap). No code changes are needed.

## Deployment

Isobar needs a **long-running Node.js process**: the hub keeps WebSocket and SSE connections open. Any container host works (Docker, Fly.io, Railway, Render, a VM). Serverless platforms such as Vercel functions do **not**, because each request would open its own upstream connections and SSE streams would be cut off.

```bash
docker build -t isobar .
docker run -p 3000:3000 --env-file .env.local isobar
```

The image is a multi-stage build on `node:22-alpine` that runs the Next.js standalone server as a non-root user, with a health check on `/api/health`. Secrets are passed at runtime and never baked into the image.

**Scaling:** run **one instance**, or one per region. Each instance keeps its own upstream connections and credit budget, so with N instances set each one's share to 1/N.

**Reverse proxies:** SSE responses are sent with `Cache-Control: no-transform` and `X-Accel-Buffering: no`. Make sure your proxy doesn't buffer `/api/stream`, and that its idle timeout is longer than the 15-second ping.

## HTTP API

| Endpoint                               | Returns                                                                                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/stream`                      | `text/event-stream`. Starts with `snapshot` (all instruments), then `update` per change (at most 4 per second per symbol) and a `ping` every 15 seconds. |
| `GET /api/candles?symbol=XAUUSD&tf=5m` | `{ candles, source, fetchedAt, stale, error? }`. `tf` is one of `1m`, `5m`, `15m`, `1h`.                                                                 |
| `GET /api/calendar`                    | `{ events, source, fetchedAt, stale, hasActuals, error? }`. Times are epoch milliseconds (UTC).                                                          |
| `GET /api/health`                      | Liveness, transports per symbol, REST poll interval, credit usage. Contains no secrets.                                                                  |

Types for these payloads live in [`src/lib/types.ts`](src/lib/types.ts).

## Project structure

```
src/
├── app/
│   ├── api/                 # stream (SSE), candles, calendar, health
│   ├── layout.tsx           # fonts, metadata
│   └── page.tsx
├── components/
│   ├── dashboard/           # header, ticker cards, news band, chart, paper desk, calendar
│   └── ui/                  # shadcn/ui primitives (new-york style)
├── hooks/                   # SSE stream context, shared clock, calendar polling, paper desk store
├── lib/                     # shared, framework-free logic: types, candles, IST time, outcomes, desk maths
├── server/                  # server-only: env, hub, credit limiter, provider clients, calendar
└── instrumentation.ts       # graceful SSE shutdown on SIGTERM
tests/
├── unit/                    # Vitest
└── e2e/                     # Playwright, plus mock/upstream.mjs (Twelve Data, Coinbase, calendar)
```

## Testing

```bash
npm test                 # unit tests (Vitest)
npm run build
npm run test:e2e         # Playwright end-to-end tests
npm run lint && npm run typecheck && npm run format:check
```

The end-to-end suite starts a local **mock of every upstream** (Twelve Data REST and WebSocket, Coinbase, the calendar feed) and two app servers. One is wired to the mock to test the live path. The other has no key and a failing calendar, to prove each widget shows a degraded state instead of numbers. Tests never touch real providers or spend credits.

CI (`.github/workflows/ci.yml`) runs lint, typecheck, format check, unit tests, the build and the end-to-end tests on every push and pull request.

## Troubleshooting

| Symptom                                                 | Likely cause                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Card shows `No feed: Server has no Twelve Data API key` | `TWELVEDATA_API_KEY` isn't set in the server's environment.                                                                          |
| Card shows `No feed: Not on this Twelve Data plan`      | The symbol isn't covered by the plan. See [free plan](#running-on-the-twelve-data-free-plan). Change `TD_SYMBOL_*` or upgrade.       |
| Card shows `Delayed` with an age such as `6m ago`       | REST polling on a small budget. This is expected on the free plan.                                                                   |
| Prices stop and show `Stale`                            | The per-minute or daily credit share is used up, or the account limit was hit by the other app. Check `/api/health` → `hub.credits`. |
| Every widget shows `Disconnected`                       | The browser lost the app server. It reconnects automatically.                                                                        |
| Calendar shows `Stale` or `unavailable`                 | The free calendar feed is down or rate-limiting. The last good copy is served while it retries.                                      |

## Security

- The API key lives in server environment variables only. It's read in `server-only` modules, sent to Twelve Data REST as an `Authorization` header, and never logged. The WebSocket requires the key in its URL; that URL is never logged either.
- `.env*` files are git-ignored except `.env.example`.
- Paper trades stay in the browser's `localStorage`; the server stores no user data.
- Default security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy` and `Permissions-Policy`.

To report a security issue, please open a private advisory on GitHub rather than a public issue.

## Roadmap

- [ ] Calendar provider with actual figures (paid; adapter in `src/server/calendar/`)
- [ ] Price alerts around high-impact releases
- [ ] Shared budget store (for example Redis) so several instances can split one credit budget

## Contributing

1. Branch from `main`.
2. Keep `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e` green.
3. Don't add placeholder or simulated values to the UI. Show a status instead.
4. Open a pull request describing the change and how you checked it.

## Disclaimer

For information and paper trading only. Market data may be delayed, incomplete or wrong. Nothing here is investment advice. Twelve Data's free plan is licensed for non-commercial use; review your data providers' terms before any commercial use.
