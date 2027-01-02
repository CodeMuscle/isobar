<div align="center">

# Isobar

**Market pressure at a glance. A one-screen market dashboard in IST: tick-by-tick prices, a live chart with a strategy scanner (CRT, ICT, SMC and more), market sessions, news, a countdown to the next high-impact release and the economic calendar.**

[![CI](https://github.com/CodeMuscle/isobar/actions/workflows/ci.yml/badge.svg)](https://github.com/CodeMuscle/isobar/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss&logoColor=white)
![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?logo=nodedotjs&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-3ea6ff)

<img src="docs/screenshot.png" alt="Isobar design: sidebar, IST clock, four price cards, next-release countdown, market sessions, open positions and paper desk" width="100%">

<sub>Design preview with sample data. The numbers in the image are not market data.</sub>

</div>

> _Isobar_ (n.): a line on a weather map joining places of equal pressure. The app is built the same way: one screen showing where the pressure is building before the next release lands.

---

## Contents

- [Features](#features)
- [Pages](#pages)
- [Telegram alerts](#telegram-alerts)
- [Sync between devices](#sync-between-devices)
- [MT5 bridge (read-only)](#mt5-bridge-read-only)
- [Deep price history](#deep-price-history)
- [AI-written market brief](#ai-written-market-brief)
- [AI agent](#ai-agent)
- [Strategy runner and report](#strategy-runner-and-report)
- [Always-on runner](#always-on-runner)
- [Trades on the chart](#trades-on-the-chart)
- [Daily strategy review](#daily-strategy-review)
- [Strategy & build report](#strategy--build-report)
- [Desk plans](#desk-plans)
- [Insights](#insights)
- [Trade rules and discipline](#trade-rules-and-discipline)
- [How it works](#how-it-works)
- [Data sources](#data-sources)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Strategy scanner](#strategy-scanner)
- [Running on free plans](#running-on-free-plans)
- [Deployment](#deployment)
- [HTTP API](#http-api)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Disclaimer](#disclaimer)
- [License](#license)

## Features

| Widget               | What it shows                                                                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Header**           | Live IST clock and cards for **XAUUSD**, **BTCUSD**, **WTOIL** and **USTEC**: tick-by-tick price, change on the day (24h for BTC), source and feed status.                                                              |
| **Next news**        | Countdown to the next high-impact **US** release (the news that moves gold), with forecast, previous and a "higher/lower than forecast" guide such as "Dollar up → Gold down". Releases at the same minute are grouped. |
| **Live chart**       | Gold candlesticks at 1m, 5m, 15m or 1H. Every tick updates the last bar as it arrives; the header shows the last tick time to the millisecond. Strategy levels can be drawn on the chart.                               |
| **Strategy scanner** | Reads the chart's candles on every update and lists active and forming setups (CRT, ICT, SMC, trend, momentum, breakout, reversal) with entry, stop, target and R:R. See [below](#strategy-scanner).                    |
| **Market news**      | Gold and macro headlines from Finnhub, refreshed every minute, with filters.                                                                                                                                            |
| **Market sessions**  | Tokyo, London and New York cards in IST with daylight saving handled per city: open or closed, countdowns, session progress and the London–New York overlap.                                                            |
| **Open positions**   | Open gold paper trades with entry, live price, stop, P&L and progress from stop to target.                                                                                                                              |
| **Paper desk**       | Today's total, realized and unrealized P&L, win rate, average R:R and trades used under the sequence rule, a rule-based insight and the risk monitor. New trades are 0.50 lot at the live price.                        |
| **Calendar**         | Today's and upcoming US releases grouped by IST day, with forecast, previous and actual, and the next high-impact row highlighted. The Economic calendar page has every currency.                                       |

**Gold only below the price cards.** The four price cards cover gold, bitcoin, WTI crude and the Nasdaq 100; everything else (chart, scanner, news, calendar, paper trading and analytics) follows XAUUSD.

**Works on any screen.** Every page is laid out for phones (from 360 px), tablets and desktops. Below 1200 px the sidebar becomes a drawer, wide tables scroll inside their card or turn into cards, and touch targets are at least 40 px. The end-to-end suite checks every page at phone, tablet and desktop widths for sideways scrolling.

**System, dark or light.** The theme button at the top right of the navbar (and the Appearance panel in Settings) picks System, Dark or Light. A first visit is dark; System follows the device and changes with it. The choice is kept on the device and applied before the first paint, so there is no flash, and the charts redraw in the theme's colours.

**Every widget states its data status.** Each one shows `Live`, `Delayed`, `Closed`, `Stale`, `Disconnected` or `No feed`. When data is missing or old, the widget says so; it never fills the gap with sample or simulated numbers.

## Pages

The sidebar has 36 pages in seven groups, and **Find a page** (Ctrl/Cmd+K) at its top jumps to any of them; star a page there to pin it to the top of the sidebar. Pages that trade use the **paper account**: it runs in your browser on live prices, and no order is ever sent to MT5 or a broker. The optional [MT5 bridge](#mt5-bridge-read-only) only reads your real account.

| Group                     | Pages                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Market**                | Gold overview (the dashboard above) · Gold charts (multi-timeframe with indicators) · AI market brief (rule-based read of trend, levels and drivers) · [AI agent](#ai-agent) (chat about the market, trades and alerts you confirm, coaching) · Gold session clock · Economic calendar · News & Fed watch (why gold is moving, DXY, yields, silver, headline sentiment, next Fed decision)                                                                                    |
| **Insights**              | [Rulebook what-if · Signal funnel · Time machine · Market weather · Strategy overlap · P&L dashboard · Strategy edge · Chart desk · Saved setups & schedules](#insights)                                                                                                                                                                                                                                                                                                      |
| **Analysis**              | Gold key levels (pivots, session highs and lows, PDH/PDL, a level ladder and a trade plan) · Liquidity & market structure (swings, BOS/CHoCH, sweeps, FVGs, order blocks) · Signals & setups (scanner on 5m, 15m and 1H with confirmations) · USD strength & DXY · Correlations · Volatility monitor (ATR, ADR, spread)                                                                                                                                                       |
| **Trading & automation**  | Algo bot monitor (start, pause and stop a bot that trades the paper account) · Open positions · Risk & position sizing · Risk guard / kill switch (daily loss measured from the start of the IST day, so a trade carried over counts only its move since then; drawdown, streak and news limits, with the daily locks clearing at 00:00 IST; per-trade rules) · Alert center (history, filters and [Telegram](#telegram-alerts)) · Execution monitor (slippage and quote age) |
| **Performance & journal** | Strategy analytics · Performance by session (and by IST hour) · Strategy rulebook (versioned strategies) · Backtest and replay (on live-feed candles or imported years of history, with costs and version compare) · Trade journal (manual entry, MT5 bridge or CSV import, CSV export) · Discipline (rule deviations)                                                                                                                                                        |
| **Reports**               | [Strategy report](#strategy-runner-and-report) (calendar, verdicts and the day-by-day trade history), [Strategy review](#daily-strategy-review) (every strategy backtested each day on all of gold's history), [Strategy & build report](#strategy--build-report) (the results in 3D, the bot against the backtest, and the build timeline)                                                                                                                                   |
| **Setup**                 | Sync & connections: owner passphrase, sync between devices, the MT5 bridge, price history imports and the AI brief's status                                                                                                                                                                                                                                                                                                                                                   |

Where a page needs data the free feeds don't have (CME FedWatch odds, bond yields), it says so instead of showing numbers. Paper trades, the journal, the rulebook and settings are kept in the browser's `localStorage` and shared live between tabs; one tab at a time runs the paper engine (stops, targets, the bot and alerts). Turn on [sync](#sync-between-devices) to carry them to your other devices.

## Telegram alerts

Alerts can also go to a Telegram chat. The bot token and chat id stay on the server; the browser never sees them.

1. In Telegram, message **@BotFather**, send `/newbot` and follow the steps. Use a bot made for this app only. BotFather gives you the **bot token**.
2. Open a chat with your new bot and send it any message (bots can't message you first).
3. In your browser, open `https://api.telegram.org/bot<token>/getUpdates` and copy `"chat":{"id":…}`. That number is the **chat id**. For a group, add the bot to the group and send a message there; group ids start with `-`.
4. Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and a long random `ISOBAR_PASSPHRASE` in the server's environment (on Vercel: Project → Settings → Environment Variables), then redeploy.
5. In the app, open **Alert center → Telegram**, enter the passphrase and press **Send test**. The passphrase is saved in that browser only after a test message gets through.

### What gets sent

Each message names its **category** (trade execution, AI agent, platform health, data quality, trade lifecycle) and **severity** (🔵 info, 🟠 warning, 🔴 critical), lists the facts as `Name: value` lines, gives the time in IST and ends with what to do next. Secrets never appear in a message.

- **Your choice.** In **Alert center → Telegram**, pick the lowest severity and the categories to forward. On the server, `TELEGRAM_ALERT_MIN_SEVERITY` (default `warning`) and `TELEGRAM_ALERT_CATEGORIES` (comma list, default all) set what the server itself reports.
- **Weekly summary.** On Sunday from 6 PM IST the always-on runner sends the week's summary (Monday to Sunday, IST): the bot's closed trades in dollars and R, by strategy (up to seven, a trade closed in parts counted once), the balance and its change over the week, and which strategies are behind their backtest. It goes out whether or not the runner trades on the server, once a week. It is a trade-lifecycle message at info severity, so it reaches Telegram only if your lowest severity there is info.
- **No floods.** The same problem is sent once per 15 minutes; the next message says how many times it repeated meanwhile.
- **Incidents.** A feed that stays down for 3 minutes, an AI provider that fails 3 times in 10 minutes, or every provider failing opens an incident: one message, a reminder after an hour if it is still open, and a "Resolved" message when it recovers.
- **Retries.** Network errors and Telegram server errors are retried twice (after 1 s and 3 s); refusals are not. The Alert center shows recent deliveries and open incidents.
- **Data quality.** Downloaded candles are checked for duplicates, wrong order, impossible OHLC values and future bars; those are reported as data-quality warnings.

Server-side checks run only while the server is running. On Vercel's free plan that means while someone has the site open.

The server relays at most 20 messages a minute and 500 a day per instance, and locks the passphrase for 10 minutes for whoever sends 10 wrong ones (100 from everyone together locks it for all). Never paste the token into an issue, a chat or the repository; if it leaks, send `/revoke` to @BotFather.

## Sync between devices

Your paper account, journal, rulebook, risk guard, alerts and page preferences can follow you between phone, tablet and computer. It needs two things on the server, both free:

1. **A store.** In Vercel, open **Storage → Create → Upstash for Redis**, pick the free plan and connect it to the project. Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`. (Elsewhere, create a free database at upstash.com and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.) The free plan's 256 MB and 500,000 commands a month are far more than one person uses.
2. **`ISOBAR_PASSPHRASE`**, a long phrase only you know. Redeploy after adding both.

Then on each device open **Sync & connections**, save the passphrase and press **Turn on sync**.

- **End-to-end encrypted.** The browser derives an AES-GCM key from your passphrase (PBKDF2, 600,000 rounds), gzips and encrypts everything before it leaves the device. The store (Upstash) holds only ciphertext. The key comes from your passphrase, which lives in your browsers and in the server's environment variables, never in the store.
- **Merging.** Each setting goes by whichever device changed it last. Trades merge one by one, so trades from two devices both survive; deleted trades stay deleted. Writes use compare-and-set, so two devices saving at once can't overwrite each other.
- **When.** Changes go out a few seconds after you make them; other devices check every two minutes and whenever you come back to the tab.
- **Not synced:** the bot's running state (each device decides whether it runs a bot), price history (too big; import it where you backtest) and the passphrase itself.
- If you change the passphrase, older devices can't open the new copy. They say so and offer to replace the server copy with their own data.

## MT5 bridge (read-only)

A small Expert Advisor, [`public/downloads/IsobarBridge.mq5`](public/downloads/IsobarBridge.mq5), runs in your MetaTrader 5 terminal and reports to Isobar:

- account balance, equity, margin and floating profit, every minute and within 2 seconds of a change;
- open positions (all symbols), shown on **Open positions**;
- closed deals, which Isobar pairs into journal trades (one per MT5 position, with volume-weighted exit and P/L including swap, commission and fees). Only gold (`XAUUSD`, `GOLD`, `XAUUSDm`…) goes into the journal, by hand or automatically;
- gold price history on request (see [below](#deep-price-history)).

**It is read-only.** The EA contains no trade functions at all, and Isobar has no endpoint that could place, change or close an order. Isobar's paper account and bot never touch MT5.

Set-up (needs the [store](#sync-between-devices) and `ISOBAR_PASSPHRASE`):

1. In **Sync & connections → MT5 bridge**, download `IsobarBridge.mq5` and press **Make a bridge token**. The token is shown once; the server keeps only its SHA-256 hash.
2. In MT5: **File → Open Data Folder**, copy the file into `MQL5/Experts`, open it in MetaEditor and press **Compile**.
3. **Tools → Options → Expert Advisors**: tick **Allow WebRequest for listed URL** and add your Isobar address (for example `https://your-app.vercel.app`). Without this MT5 refuses every request, and the EA says so in the Experts tab.
4. Drag **IsobarBridge** onto any chart and fill in `ServerUrl` and `BridgeToken`. The Experts tab logs each step.

MT5 has to be running for the bridge to report; when it stops, pages say **Not reporting** with the time of the last report. Times from the broker's server clock are converted to UTC using the terminal's own offset. Each heartbeat costs about two store commands, roughly 90,000 a month at the default 60 seconds. **Make a new token** or **Disconnect** cuts off the old one at once.

## Deep price history

The live feeds give a few months of candles. For backtests over years, add history in **Sync & connections → Price history**. It is stored in the browser (IndexedDB, in monthly blocks), and the Backtest page's **Imported history** switch runs on it. 1H, 4H and 1D are built from finer bars when you only have those.

Backtests run on 5M, 15M, 1H, 4H or 1D. Liquidity Sweep + MSS and the previous-day reversal enter on 5M, so test them on 5M; the page offers to switch when another timeframe is picked. The live feed holds only a few days of 5M bars, so import 5M history for a longer test. The strategy runner also reads these two setups from 5M bars whatever its own timeframe; before this, on 15M or 1H it never found their entries.

Each backtest result shows:

- **A candle check** of the exact range it ran on: repeated or out-of-order candles, impossible prices and future candles (errors that can make the result wrong), plus missing candles outside the weekend and unusually large candles. It also gives the data source, timeframe, date range and a short data id, so two results can be traced to the same candles.
- **Costs** you set: spread once on entry, slippage on both fills and commission per lot. "Costs paid" totals them and compares them with gross profit.
- **More measures**: return on balance, longest winning and losing runs, median time in a trade, largest win and loss, recovery factor, and long/short split. Sharpe and Sortino are per trade, not annualised, and appear only with 30 or more trades. Fewer than 30 trades gets a small-sample warning; fewer than 10, a stronger one.
- **In sample and out of sample**: hold back the latest 20–40% of the range to see whether the rules still work on candles you didn't tune them on.

| Source                                                                                               | How                                                                                                                                               | Notes                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Your MT5 terminal via the bridge** (best)                                                          | **Download gold history from MT5**: pick a timeframe and up to 500,000 bars                                                                       | The EA uploads in chunks of 5,000 bars through the store; the browser saves them and clears the server copy. MT5 sends what it has: raise **Tools → Options → Charts → Max bars in chart** for more. |
| MT5 **Export bars**                                                                                  | **View → Symbols → Bars**, choose XAUUSD and a timeframe, **Request**, **Export Bars**, then **Import bars CSV**                                  | Times are your broker's server time; with the bridge connected Isobar uses its offset, otherwise pick the zone.                                                                                      |
| [HistData.com](https://www.histdata.com/download-free-forex-data/?/ascii/1-minute-bar-quotes/xauusd) | Free XAUUSD 1-minute files per year since 2009 (Generic ASCII)                                                                                    | Times are EST without daylight saving; Isobar reads them as such.                                                                                                                                    |
| Dukascopy                                                                                            | Their historical data export (free account), or on your own computer: `npx dukascopy-node -i xauusd -from 2015-01-01 -to 2026-12-01 -t h1 -f csv` | GMT times. Dukascopy's free feed rate-limits automated downloads, so big ranges are slow; Isobar's server never calls it.                                                                            |

Files are read as a stream, so a 100 MB minute file imports without freezing the page. Rows that aren't bars are counted and skipped, and the timeframe is detected from the gaps between bars.

## AI-written market brief

The AI market brief page always shows the rule-based read. With a key on the server it also shows a short **written brief**, made from the same computed numbers, the week's USD events and recent gold headlines.

- **Free: Groq.** Create an API key at [console.groq.com](https://console.groq.com/keys) (no card, no Google Cloud project) and set `GROQ_API_KEY`. Isobar picks the best open model the key can use, such as `openai/gpt-oss-120b` or Llama 3.3 70B (`GROQ_MODEL` pins one). The [free limits](https://console.groq.com/docs/rate-limits) are far above one brief every 30 minutes.
- **Free: Gemini.** Create an API key in [Google AI Studio](https://aistudio.google.com/) and set `GEMINI_API_KEY`. If you can't create more Google Cloud projects, import an existing one in AI Studio and make the key there. Isobar picks the newest Flash model the key can use (`GEMINI_MODEL` pins one). On the free tier Google may use prompts to improve its products; Isobar sends only market data.
- **Paid, optional: Claude.** Set `ANTHROPIC_API_KEY` and Claude writes it. `ANTHROPIC_MODEL` defaults to `claude-opus-5-5` (about $4 per million input and $20 per million output tokens); `claude-haiku-5-5` costs a small fraction of that. Requests use server-side fallback (`fallbacks: "default"`), so a declined request is retried on Anthropic's default fallback model.

With more than one key, the server tries Claude, then Gemini, then Groq: if one fails or is out of free quota, the next writes the brief, and the page names whichever wrote it.

The server writes at most one brief every `BRIEF_REFRESH_MINUTES` (30) and everyone shares it, so visitors can't run up usage. It is told to quote only prices from the facts it is given, and levels more than 8% from the price are dropped. AI can be wrong; the page says so.

## AI agent

The AI agent page is a chat for the owner. It runs on the same keys as the written brief (Groq or Gemini free, Claude optional; Claude is tried first, then Gemini, then Groq) and needs the owner passphrase, because it reads your paper account and spends the server's AI quota.

- **Market chat.** It looks things up with tools on the server: live prices, the gold analysis across timeframes, key levels, the calendar, headlines and the signal scanner. It is told never to state a number a tool didn't give it.
- **Paper trades by chat.** It can only _suggest_ a trade (with a stop and a target), closing a position, or a price alert. Each suggestion appears as a card; nothing happens until you press its button, and the trade then goes through the paper desk's usual checks at the live price. A suggestion is refused while new trades are locked by the risk guard.
- **Alerts and Telegram.** Price alerts you confirm fire once in the Alert center, and on Telegram if that is on.
- **Review and coaching.** It reads statistics over your closed paper trades (win rate, expectancy, streaks, results by session, strategy and weekday) and suggests concrete changes.

- **One conversation per trade.** Every trade has a **Details** button (journal, open positions, the dashboard's paper desk). It shows the recorded facts and how far price travelled while the trade was open (peak profit, deepest drawdown, how much was given back, result and best in R, from candle highs and lows), and **Summarise this trade** starts an AI conversation about that trade alone. The agent reads the trade's record, its price path and your similar trades, and labels what is recorded, what is calculated and what is its own reading. A trade can have several conversations; each stays tied to its trade.
- **Floating assistant.** A chat button sits at the bottom right of every page for general questions. After a few seconds' pause it may offer one short question to try; it shows at most once every few minutes, stops after three dismissals in a day, and can be turned off in the panel.
- **System conversations.** **System check** on the AI agent page starts a conversation about the app itself. The agent reads the server's view (each price feed's state and last quote, AI provider failures, Telegram set-up, open incidents and recent deliveries) and what your browser recorded (the bot's and the strategy runner's log, recent alerts and refused orders), and says what happened, when, and whether it is still open. It never sees or repeats keys, chat ids or the passphrase. The server's view covers only the time since that server instance started.
- **History.** The AI agent page lists every conversation (general, per trade and system) with search, filters, rename, archive and delete. A trade conversation links back to its trade.
- **Live progress.** While the agent works, the chat shows which provider is answering and each step as it happens ("Groq is checking live prices…"). Then the reply appears word by word as the model writes it (Claude, Gemini and Groq all stream); words written before the agent looks something up are cleared when it does, and if a provider fails part-way the next one starts the reply afresh. Screen readers hear the finished reply once.
- **Providers.** You can pick which provider answers first. If it fails, the next one answers and the reply says so (“Gemini failed, so Groq answered”).
- **Voice.** Press the microphone beside **Send**, press **Alt+V** on any page, or press and hold the chat button, then speak. The words show as you talk and the phrase runs the moment you stop: a question goes straight to the agent with no need to press Send, and a few commands run at once with no AI at all: "open positions" (or any page's name), "dark mode", "light mode", "new chat", "close", "cancel". A trade asked for by voice is still only a card you confirm. **Listen for "Hey Isobar"** (in the chat's footer, off by default) keeps the microphone on while the tab is open and shown, so "Hey Isobar, open the journal" or "Hey Isobar, what's gold doing?" works hands-free. Speech recognition is the browser's own (Chrome, Edge, Safari; not Firefox): Chrome sends the audio to Google's speech service to turn it into text, and with hands-free listening on it does so the whole time.

Conversations stay in your browser and are not synced. Each question sends the recent conversation, a summary of the paper account and, for a trade conversation, that trade's record (for a system conversation, the recent bot, runner, alert and refused-order log) to your server, which forwards it to the AI provider; the server keeps none of it. It allows 12 questions a minute and 300 a day. Risk checks, sizing and the risk lock are done by the app's own rules, never by the AI.

On wide screens the sidebar can be collapsed to icons (the **Collapse** button at its foot); the choice is kept per device. Phones and tablets keep the slide-out menu.

## Weekly review

**Performance → Weekly review** shows one IST week (Monday to Sunday) of closed paper trades at a time; ‹ and › step through the weeks since your first trade.

- Trades closed and won, net in dollars and R, and the balance from the week's start.
- The closed balance through the week, and each day's result.
- **Rules kept or broken**: the Discipline page's measures (trade rules, sessions, widened stops, over-cap days, quick re-entries, stacked positions, losing runs) for that week alone, with the trades behind each one.
- The best and worst three trades, each opening its trade conversation, and results by strategy or source.
- **Notes for this week**: a box that keeps its own notes for each week, saved on this device as you type.

## Trades on the chart

**Gold charts**, **Chart desk** and **Open positions** draw every open gold trade (yours and the bot's) on the chart: its entry with a label giving the side, size, live result in dollars and R and, for the trade you pick, its strategy; its stop-loss and take-profit; and TP1 to TP3 for the picked trade. The price scale widens to keep the picked trade's stop and target in view.

The **Live trades** panel beside the chart lists each trade with its strategy, live result in dollars and R, entry and price now, planned reward to risk, stop and target with their distance from the price, dollars at risk, time open and which TPs price has reached. Pick a trade to manage it:

- Drag its **SL** or **TP** handle on the chart (or focus it and use the arrow keys), then **Save** under the chart. Nothing moves until you save.
- **Edit SL / TP** by typing prices, **SL to break-even** once in profit, **Close half**, **Close** (with a second tap to confirm), or **Close all**.

Every change is checked against the live price (a long's stop below it, its target above it) and logged. A change to a trade the always-on runner opened is stamped and sent to the server, which takes it on its next tick; the newer change wins on every device.

### Price alerts on the chart

**Gold charts**, the home chart, **Chart desk** and **Open positions** draw every waiting price alert as an amber dotted line with a handle (↑ waits for a rise to the level, ↓ for a fall).

- **Set one:** press **+ Alert** at the chart's top right, then tap the chart at the price to watch (Esc or **Cancel** to stop). Above the price it waits for a rise, below for a fall.
- **Move one:** drag its handle, or focus it and use the arrow keys (0.10 a press, Shift for 1.00). Moving it across the price flips which way it waits.
- **Remove one:** the **×** beside the handle.

Alerts set by the agent or elsewhere show on the chart too. An alert fires once, in the Alert center and on Telegram if that is on, and never trades.

## Strategy runner and report

The **strategy runner** trades gold on the paper account with every scanner strategy on its own, while Isobar is open in a browser tab, or on the server with no tab open (see [Always-on runner](#always-on-runner)):

- Each strategy takes up to **three trades a day** (IST), one at a time, 0.50 lot each (the [desk plans](#desk-plans) size by risk instead). A new setup opens a trade; its stop or target closes it.
- **Two wins in a row**: that strategy stops for the day, with no third trade. **Three losses**: it stops for the day too (a desk plan stops after its own number, two by default). The other strategies carry on.
- The risk guard's lock, pause and stop still block new entries. Runner trades don't count towards the account-wide trade sequence rule.
- **After a drawdown.** Risk guard → **Where the drawdown came from** shows the trades since the account last set its high: by strategy (with each one's share of the losses), by IST day, the worst five and the longest losing run. Its **cautious restart** offers three changes, each optional, applied only after you confirm: measure the drawdown from today's equity (the account-drawdown lock otherwise comes straight back, since the old high stays), trade at half size (0.25 lot, and half the desk plans' risk) until you change it back, and switch off bot strategies that caused a quarter of the losses or more over three trades or more. Both runners, browser and server, follow it.
- New strategies added to the scanner join the runner automatically; any strategy can be switched off.

The runner starts by itself every day. On a device's first load it stops the old algo bot and the account's P&L counts from zero from that day (never before 17 December 2026, the launch day); earlier trades stay in the journal. With no tab open nothing trades; opening a tab picks up setups from the last two bars that price has not yet run through. **Start again from tomorrow** on the report page does the same again. Turn the runner on for one device only if you sync.

The **Strategy report** page (Reports in the sidebar) shows the runner's P&L on a calendar: each day's result in its box, a weekly view with week totals, and a monthly view by year, for all strategies or one. Each strategy gets a verdict from its own numbers: **Too early** under 10 trades; **Keep** when profitable with a profit factor of 1.2 or more; **Best** for the kept strategy with the highest average per trade; **Improving** when its later trades average clearly more than its earlier ones; **Consider removing** after 20+ trades that lose with a profit factor under 0.9 and no improvement; otherwise **Watch**.

**Day-by-day trade history** (on the same page): pick any day with the date box, the arrows, a calendar box or the list of trading days, and see every trade that closed that IST day: entry and exit times, how long it was held, entry, stop, target, exit, R, P&L and what closed it, with the day's totals, its best and worst trade, how the P&L moved through the day and each strategy's share. Each trade links to its chart, and any day downloads as CSV. Trades count on the day they closed.

## Always-on runner

Set **Runs in** on the Strategy report to **Server, always on** and the runner trades with no browser open. A scheduler calls the server every five minutes; each call reads fresh gold bars, closes the runner's trades whose stop or target a closed 5M bar reached (the stop first when one bar reached both, at the bar's open when price gapped past it), and opens new setups under the same rules as the browser runner: each strategy's daily rule, your schedules, the risk guard's lock, pause and stop, the per-trade rules, and sane stop and target levels. It holds back new entries when the newest 5M bar is over 12 minutes old, and says so. A loss, drawdown or losing-streak limit sets the guard lock on the server too. The daily ones (daily loss, daily drawdown, consecutive losses) clear by themselves at the next 00:00 IST, with an alert, so the runner trades again every new day; the account drawdown lock stays until you reset it. A reset on any device clears the lock everywhere. Each new trade carries its stop-loss and TP1, TP2 and TP3 (1R, 2R, and the strategy's target, or thirds of a target at 2R or nearer); the entry alert lists them and one alert goes out as each TP is reached, while the trade still exits by its own rule. Call the tick from a scheduler you can rely on: GitHub's scheduled workflows run hours apart under load, so use a free cron service such as cron-job.org (POST every 5 minutes with the `Authorization: Bearer` header) and keep the GitHub workflow as a backup. `/api/health` shows the gaps between recent ticks.

Open browsers send the server the runner's settings and a compact copy of the account (open trades, the last week of closed ones, and the balance from the rest), and every 30 seconds fetch its trades, its signals for the Signal funnel, its log lines (marked "Server:") and its alerts. With Telegram on in the Alert center, the server sends the runner's alerts itself, with your category and severity choices. Switch back to **This browser** any time; the server then only finishes managing trades it opened until the browser takes them over.

Unlike [sync](#sync-between-devices), this isn't end-to-end encrypted: the server has to read the runner's settings and trades to trade them, so they sit in the store as plain JSON (paper trades only; no keys or passwords are in them).

Set-up, all on free plans (the **Keys & config** page lists each value, where it goes and whether the server has it, never the value itself):

1. A [store](#sync-between-devices) and `ISOBAR_PASSPHRASE` on the server, as for sync.
2. **`RUNNER_TICK_SECRET`**, a long random string (for example `openssl rand -hex 32`), in the server's environment. Redeploy.
3. In the GitHub repository, Settings → Secrets and variables → Actions: the secret **`RUNNER_TICK_SECRET`** (the same value) and the variable **`ISOBAR_URL`** (such as `https://isobar-kappa.vercel.app`). The [Runner tick](.github/workflows/runner-tick.yml) workflow then calls `POST /api/runner/tick` every five minutes, Sunday to Friday UTC. Run it once by hand from the Actions tab to check.

GitHub may start scheduled runs a few minutes late, and turns schedules off in a repository with no activity for 60 days (re-enable it from the Actions tab). Any other scheduler works too, such as a free cron-job.org job sending `POST` with `Authorization: Bearer <RUNNER_TICK_SECRET>`.

## Daily strategy review

The **Strategy review** page (Reports in the sidebar) backtests every strategy the runner can trade, plus the two backtest-only plans, on all of gold's stored 5-minute history every day, and gives each a verdict from fixed rules:

- **Keep**: at least 60 trades, a profit factor of 1.2 or more, a positive average after costs, profitable in at least 60% of its years, money made over the last three years, and a worst drawdown under 25%.
- **Watch**: misses that bar, but made 0.05R a trade or more over the last three years.
- **Switch off**: everything else.

Nothing changes in the runner by itself. **Apply to the bot** shows which strategies it would turn on and off, and changes the runner's list only after you confirm.

**Behind its backtest.** Every six hours the always-on runner compares each strategy's live results with the latest review. A strategy with at least 20 live trades whose average R a trade is more than two standard errors below its backtest's (about 1 in 40 by chance) raises a warning: in the runner log, the Alert center and Telegram ("Strategy behind its backtest", under Execution). It says so again after every 10 more trades while the gap holds. Only reviews built on 3 years of history or more count, and only strategies the review tested on 60 trades or more. Each trade counts once in R of the risk it took, a trade closed in parts included, so a half-size Turtle trade weighs the same as a full one. Nothing is switched off by itself. The check sees the server runner's own trades for 400 days, but only the browser's latest 50 trades (or last week's), so it works best with the always-on runner.

The history lives on the server, one key per month. To fill it once, download XAU/USD **1-Minute Bar Quotes** (ASCII or MetaTrader) for each year from [HistData.com](https://www.histdata.com/download-free-forex-data/) and pick the ZIP files under **Price history** on the page; the browser unzips them, builds 5-minute bars (HistData's New York standard time moved to UTC) and sends them month by month. Or, on a computer with Node.js, download Dukascopy's free history with its own tool, `npx dukascopy-node -i xauusd -from 2009-01-01 -t m5 -f csv` (it goes at Dukascopy's pace and can take an hour or more), and pick the CSV it writes. The page reads it a line at a time, so a file of hundreds of megabytes is fine, and takes dukascopy-node's CSV (times in milliseconds, UTC) and Dukascopy's own web export ("Gmt time"). A CSV whose times carry no time zone, or with bars longer than 5 minutes, is refused with the reason. Dukascopy's feed refuses automated downloads from shared cloud addresses, so the GitHub job can't fetch the history itself. After that, the always-on runner adds its newest closed 5-minute bars about once an hour.

The review needs at least 3 years of history. With less stored, the GitHub job stops before backtesting and fails (GitHub emails the repository owner), and the server refuses a report built on less. A short report stored before this check shows a warning on the Strategy review and report pages, and can't be applied.

The [Strategy review](.github/workflows/strategy-review.yml) workflow runs at 03:23 UTC every day (or by hand from the Actions tab) with the same `RUNNER_TICK_SECRET` secret and `ISOBAR_URL` variable as the runner tick. It downloads the history, runs the strategies in four parts side by side, and posts the report. Costs as on the Backtest page: a $50,000 account, 0.5% risk, $0.20 spread, $7 commission and $0.05 slippage. Scanner setups are taken as the runner takes them: when first active within two bars of forming. Bollinger squeeze and the two RSI divergences only raise a watch alert (no entry), so they are never traded and the review leaves them out. An Inverse FVG or an order block retest is stamped at the first candle that comes back into the gap or block after the break, so it is taken on that retest. The test has no historical news calendar, so it doesn't skip CPI, NFP and FOMC as the runner does.

## Strategy & build report

The **Strategy & build report** page (Reports in the sidebar) shows the latest daily review in pictures, refreshed every day:

- **Headline**: how many strategies make money after costs and which, on how many years and trades, and how many releases the app has shipped.
- **Every strategy, every year**: a 3D landscape of yearly results in R that turns as you move across it (point at a bar for its numbers), or a flat heatmap with every value printed.
- **Running total in R**: each strategy's results added up trade by trade; press names to pick lines out, and move along the chart for the totals at any date.
- **Scorecard**: every measure the verdict uses, sortable, with what changed since the review before.
- **The bot's trades against the backtest**: the bot's closed paper trades for each strategy, measured the same way, beside its backtest.
- **How the app was built**: every merged pull request by date and by the part of the app it changed, read from GitHub every six hours (`GET /api/releases`). On Vercel the repository comes from the deployment; elsewhere set `GITHUB_REPO` (`owner/name`).

## Desk plans

Four written trading plans that the runner trades alongside the scanner, each on its own timeframe, with exits managed after entry. They show in the runner's strategy list (switch any off), on Strategy analytics and the performance filters under **Desk plans**, and in the Rulebook for the Backtest page.

| Plan                      | Chart                  | Entry                                                                                                                                                                                        | Stop                                                                                                  | Exit                                                                                                     |
| ------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Trend pullback**        | 4H direction, 1H entry | Long only while the last closed 4H bar is above its 200 EMA and the 50 EMA is above the 200 (short in reverse). A closed 1H candle dips to the 20 or 50 EMA and closes back the trend's way. | Beyond the last 1H swing (plus 0.1 ATR); 1.5× ATR(14) when no swing lies within 3 ATR.                | Half off at **2R** with the stop to entry; the rest trails 1.5 ATR behind the best price.                |
| **London range breakout** | 15M                    | The Asian range is 5:30 AM–12:30 PM IST. The first 15M close outside it after London opens at 1:30 PM IST. A day whose range is wider than 60% of the 14-day ATR is skipped, and shown so.   | The other side of the range.                                                                          | 1.5× the range (1×, 1.25× or 1.5×); anything still open closes at the **New York close**, 5 PM New York. |
| **Daily breakout swing**  | Daily                  | A daily close above the prior 20 days' high buys; below their low sells.                                                                                                                     | 2× ATR(14), trailed behind the best price.                                                            | The trailing stop; no fixed target. Few trades, wide stops, holds for days or weeks.                     |
| **Turtle 55/20 breakout** | Daily                  | The Turtles' System 2 on daily closes: a close above the prior 55 days' high buys; below their low sells. No adding units.                                                                   | 2N, where N is ATR(20); each day it moves up to the 20-day low (down to the 20-day high for a short). | The 20-day exit; no fixed target. Rare trades that hold for weeks.                                       |

Rules for all four, shown and changeable under **Desk plans** on the Strategy report:

- **Risk**: each trade is sized to risk 0.5% of the balance (0.75% or 1% to choose), rounded down to 0.01 lot; a stop too wide for 0.01 lot skips the setup and says so.
- **One move, not two**: a 55-day breakout is always a 20-day breakout too, so the Turtle and the Daily breakout swing trade the same moves (in the 17.5-year review, 79 of the Turtle's 81 trades opened while the daily swing already held that move). So whichever of the two opens second, while the other holds a gold trade in the same direction, opens at half the risk (the daily swing often re-enters during a long Turtle trade: 57 of its 229 trades did). The trade's note and the runner log say so.
- **Two losses** in an IST day stop that plan for the day (1–3 to choose). The runner's three-trade cap and two-wins rule still apply.
- **News**: no new plan entries 30 minutes either side of US CPI, non-farm payrolls and FOMC releases (statement, rate decision, press conference, minutes), read from the calendar (off, 15, 30 or 60 minutes). Gold moves hard on US yields and the dollar around them.

Both runners manage plan trades: in the browser on every price tick, on the server bar by bar on closed 5M bars (a bar touching the stop and the 2R level counts as the stop). The half taken at 2R is booked into the trade's result when the rest closes, and counts in the account's equity meanwhile; the journal records the trade at its full size.

The 200 EMA needs 201 closed 4H bars and the price feed serves about 180, so the trend pullback waits ("4H history 180 of 201") while the runner keeps every 4H bar it sees, in the browser and in the server's store; it is ready after a few trading days. To **backtest** the trend pullback, import 1H history first (see [Deep price history](#deep-price-history)): it needs about 250 4H bars, some nine weeks of 1H bars, and says so when there are fewer. The London breakout backtests on 15M or 5M bars and the daily swing on daily or finer bars; each folds the bars to its own timeframe, sizes by risk and applies the rules above. The backtest's news window only knows this week's calendar.

**Backtest-only plans.** Two more plans run on the Backtest page (pick them in the Rulebook) but the runner never trades them, until imported history shows whether they work on gold:

- **NY opening range breakout** (15M or 5M bars): the range of 9:30–10:00 AM New York; the first 15M close outside it between 10:00 AM and noon; stop at the other side, target 2R, out by the New York close. It is separate from the scanner's ORB setup (a 9:30–9:45 range, 1:3 target).
- **NR7 breakout** (1H or finer bars): a day with the narrowest range of the last seven (Toby Crabel's NR7); on the next day the first 1H close outside it; stop at the other side, target 2R, out by the New York close.

Why these: the published evidence for trend-following on gold is the strongest of the ideas tested (time-series momentum, Moskowitz, Ooi and Pedersen 2012, whose 58 futures include gold), which is why the Turtle trades on the runner. The intraday ideas rest on practitioner books (Crabel's opening range and NR7 work) rather than gold-specific research, so they stay in the backtester. None of them is proven profitable: on the 500 daily bars the feed serves (May 2025 to Dec 2026), the Turtle's 55/20 rule took only four trades.

The scanner's older **London breakout** (holding outside the Asian range during London, 1:3 target) is separate from the desk plan, the **London range breakout**. It trades only with gold's daily trend: long when the last daily close is above the 50-day EMA, short when below. Unknown trend (under 60 days of daily bars, so also a backtest on short history) means it only watches. Over 2009–2026 at the review's costs, the filter took it from 1,931 trades, profit factor 1.03, +50.5R to 1,548 trades, 1.07, +86.5R: the breakouts against the trend lost money in both halves. It still loses money at a spread of $1.50 or more, so it stays on Watch.

## Insights

The Insights pages read your closed paper trades as they are; with too few trades they say so rather than drawing conclusions. Each can switch between all paper trades and the strategy runner's, over 30 days, 90 days or all time.

1. **Rulebook what-if**: replay your real trades under rules you switch on (no entries before or from a time, skipped weekdays, most trades a day, a day loss or profit stop, stop after losses in a row, a wait after a loss, strategies left out). It can only remove trades, so a trade a rule would have made room for is never invented. Shows the result against what actually happened, and what the skipped trades saved and cost.
2. **Signal funnel**: what became of each setup the runner found: seen, sent, opened, closed, closed green, and why the rest dropped out (missed with no tab open, skipped by a daily rule or schedule, blocked by the risk guard, refused at the order). The log starts with this version and is kept in the browser.
3. **Time machine**: replay any day on the gold 15M chart with its trades (older days need imported history), the day's key moments, results by weekday and entry hour, and what you would have made had you stopped entering at each hour.
4. **Market weather**: each gold day labelled from its daily candle against the 20 days before (trend up or down, sideways, wild, mild drift; gap up, flat or gap down), and how each strategy does on each kind of day.
5. **Strategy overlap**: daily P&L correlation between strategies, days when every strategy that traded lost, and every combination of strategies run on your real days.
6. **P&L dashboard**: a 26-week calendar heatmap, green and red day streaks, how trades end, results by weekday, and how much of the net rests on the biggest winners.
7. **Strategy edge**: a plain call per strategy (real edge, one-trade edge, fading, no edge, too early) with its reason. It switches nothing off.
8. **Chart desk**: draw an entry line, stop and target on the gold 5M chart; the first 5M candle that closes at or beyond the line opens a paper trade through the usual checks (risk guard, trade rules, a live price). If the price is already past the stop or target by then, no trade is opened. Works only while a tab is open; nothing goes to a broker.
9. **Saved setups & schedules**: IST windows and weekdays in which named strategies may trade. Off by default: until you switch schedules on, the runner trades as before. When on, a setup outside a running schedule is skipped and logged.
10. **Find a page** (Ctrl/Cmd+K or the button at the top of the sidebar), with pins.

## Trade rules and discipline

Once you are trading, the app holds you to the rules you set rather than leaving it to judgement in the moment.

- **Trade rules** (Risk guard → Trade rules): every entry needs a stop, a minimum reward-to-risk (for example 1:2), and a maximum risk per trade as a share of the balance. Each is off until you set it. They are checked in code before every paper order, whoever places it: you, a signal, a strategy, the bot or the AI assistant. An order that fails is refused and logged with the reason, and the New trade dialog shows each rule passing or failing before you press Buy or Sell.
- **Risk lock and pause** now stop manual entries as well as automated ones.
- **The AI assistant explains, it doesn't decide.** It gets the guard's limits and your rules, can check a setup with `check_trade_rules`, and must quote the threshold and the measured number ("the rule needs at least 1:2; this setup gives about 1:1.3"). A proposal that breaks a rule never becomes a card.
- **Discipline page** (Performance → Discipline) counts measurable differences between what was done and the rules, over 7 days, 30 days or all time: entries outside the trade rules or allowed sessions, stops widened or removed after entry, days over the trade cap, entries within 15 minutes of a loss, stacked same-direction positions, bot or strategy trades closed by hand, and 3+ losses in a row in the same strategy and session. Orders the checks refused are listed separately. Each item links to its trade. Nothing is labelled emotional; it only shows which rule was broken and by how much.

## How it works

```mermaid
flowchart LR
  subgraph Upstream
    BQ[biquote<br/>SignalR + REST]
    AT[AllTick<br/>WebSocket + REST]
    TD[Twelve Data<br/>WebSocket + REST]
    CB[Coinbase<br/>WebSocket + REST]
    FH[Finnhub<br/>news]
    FF[Calendar feed<br/>JSON]
  end
  subgraph Server["Next.js server (one long-running Node process)"]
    HUB[MarketHub<br/>single upstream connection<br/>credit limiter · caches]
    CAL[Calendar service<br/>cache]
    NEWS[News service<br/>cache]
    SSE["/api/stream (SSE)"]
    CANDLES["/api/candles"]
    CALAPI["/api/calendar"]
    NEWSAPI["/api/news"]
  end
  BQ --> HUB
  AT --> HUB
  TD --> HUB
  CB --> HUB
  FF --> CAL
  FH --> NEWS
  NEWS --> NEWSAPI
  HUB --> SSE
  HUB --> CANDLES
  CAL --> CALAPI
  SSE --> B1[Browser tab]
  SSE --> B2[Browser tab]
  CANDLES --> B1
  CALAPI --> B1
  NEWSAPI --> B1
```

- **One upstream connection, fanned out.** Browsers never call a data provider. One `MarketHub` per server process holds the provider connections and pushes updates to every open tab over Server-Sent Events. Ten open tabs use the same number of upstream credits as one.
- **On-demand.** Feeds open when the first viewer connects and close `IDLE_SHUTDOWN_SECONDS` after the last one leaves, so no credits are spent while nobody is watching.
- **Streaming first.** Gold, oil and the Nasdaq stream tick by tick from biquote (SignalR) or AllTick (WebSocket); Bitcoin from Coinbase. Updates reach the browser at up to 10 per second per symbol. With Twelve Data, symbols the plan refuses on the WebSocket move to REST polling sized to the credit budget.
- **Provider names are resolved, not guessed.** Each instrument lists candidate symbol names (`BIQUOTE_SYMBOL_*`, `ALLTICK_CODE_*`); the hub uses the first one the provider actually quotes and reports it in `/api/health`.
- **Built for a shared API key.** `CreditLimiter` caps this app at its configured share per minute and per UTC day. It also pauses when Twelve Data reports that the account has no credits left (HTTP `429` or `api-credits-left: 0`), so usage by another app on the same key is respected too.
- **Spends credits only where they change something.** Quotes load first, so closed markets aren't polled. Symbols the plan doesn't cover are marked `No feed` and never requested again. Concurrent candle requests are merged into one upstream call and cached per symbol and timeframe.
- **Recovers on its own.** Upstream sockets reconnect with jittered exponential backoff, a connect timeout and a silence watchdog. In the browser, a watchdog on server pings marks the page `Disconnected` within seconds of losing the server.
- **Deploys cleanly.** On `SIGTERM` the server ends every SSE stream so browsers reconnect to the new instance and the old process can exit.

## Data sources

| Data                                         | Default source                                                                       | Cost         | Notes                                                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| XAUUSD, WTOIL, USTEC prices and candles      | [biquote](https://biquote.io)                                                        | Free, no key | CFD prices from a MetaTrader 5 broker feed (mid of bid/ask), streamed over SignalR. Not exchange data. Switch with `FEED_SOURCE`. |
| Alternative: same instruments                | [AllTick](https://alltick.co)                                                        | Free key     | `FEED_SOURCE=alltick`. Free plan: one WebSocket per token, 5 symbols, REST once per 10 s and 1,000 a day.                         |
| Alternative: same instruments                | [Twelve Data](https://twelvedata.com)                                                | Your plan    | `FEED_SOURCE=twelvedata`. Oil and indices need a paid plan. See [free plans](#running-on-free-plans).                             |
| BTCUSD prices and candles                    | [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/docs/welcome) public feed | Free, no key | `BTC_SOURCE` can also be `biquote`, `alltick` or `twelvedata`.                                                                    |
| News headlines                               | [Finnhub](https://finnhub.io/docs/api/market-news) market news                       | Free key     | General, forex and crypto categories, refreshed every minute and cached server-side.                                              |
| Economic calendar and next-release countdown | Forex Factory weekly export (`nfs.faireconomy.media`)                                | Free, no key | Unofficial, refreshed about hourly, **no actual figures**. Cached server-side for 15 minutes to stay polite.                      |
| Sync and MT5 bridge store                    | [Upstash Redis](https://upstash.com/docs/redis/overall/pricing) (Vercel Marketplace) | Free plan    | 256 MB, 500,000 commands a month. Optional; without it sync and the bridge say they aren't set up.                                |
| Written market brief                         | [Groq](https://console.groq.com/docs/rate-limits), Gemini or Anthropic               | Free / paid  | Optional. One brief per 30 minutes, shared by everyone.                                                                           |

**Why biquote by default:** it is the only source found that streams gold, WTI and the Nasdaq 100 tick by tick for free with no key, and it serves candles for every chart timeframe. It is a small independent service, so check its terms before commercial use; switching to AllTick or Twelve Data is one environment variable.

## Quick start

Prerequisites: **Node.js 22+**. No key is needed for prices; add a free Finnhub key for news.

```bash
git clone https://github.com/CodeMuscle/isobar.git
cd isobar
npm ci
cp .env.example .env.local      # optional: FINNHUB_API_KEY, ALLTICK_TOKEN, TWELVEDATA_API_KEY
npm run dev                     # http://localhost:3000
```

Production build:

```bash
npm run build
npm start                       # runs the standalone server on $PORT (default 3000)
```

## Configuration

All variables are read **on the server only** and validated at startup with Zod (`src/server/env.ts`). None of them is sent to the browser.

| Variable                                                                           | Default                      | Purpose                                                                                                                       |
| ---------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `FEED_SOURCE`                                                                      | `biquote`                    | Price source for `FEED_INSTRUMENTS`: `biquote`, `alltick` or `twelvedata`.                                                    |
| `FEED_INSTRUMENTS`                                                                 | `XAUUSD,WTOIL,USTEC`         | Instruments that use `FEED_SOURCE`.                                                                                           |
| `BIQUOTE_SYMBOL_*`                                                                 | see `.env.example`           | biquote names to try per instrument, in order.                                                                                |
| `ALLTICK_TOKEN`                                                                    | —                            | AllTick token (only for `alltick`). One token allows one WebSocket.                                                           |
| `ALLTICK_CODE_*`                                                                   | see `.env.example`           | AllTick codes to try per instrument; a refused code falls through to the next.                                                |
| `ALLTICK_REST_MIN_GAP_SECONDS`, `ALLTICK_REST_PER_DAY`                             | `10`, `900`                  | AllTick REST pace and daily cap (free plan limits).                                                                           |
| `FINNHUB_API_KEY`                                                                  | —                            | Finnhub key for news. Without it the news panel shows `No feed`.                                                              |
| `NEWS_CATEGORIES`, `NEWS_REFRESH_SECONDS`                                          | `general,forex,crypto`, `60` | Finnhub categories and refresh interval.                                                                                      |
| `STREAM_ROTATE_SECONDS`                                                            | `280` on Vercel, else `0`    | Ends each browser stream before a serverless time limit; the browser reconnects at once.                                      |
| `TWELVEDATA_API_KEY`                                                               | —                            | Twelve Data API key (only for `twelvedata`).                                                                                  |
| `TWELVEDATA_MODE`                                                                  | `auto`                       | `auto` tries the WebSocket and falls back to REST per symbol. `ws` and `rest` force one transport.                            |
| `TWELVEDATA_CREDITS_PER_MINUTE`                                                    | `4`                          | This app's share of the account's per-minute credits.                                                                         |
| `TWELVEDATA_CREDITS_PER_DAY`                                                       | `400`                        | This app's share of the daily credits. `0` means no daily cap (paid plans).                                                   |
| `TWELVEDATA_MIN_POLL_SECONDS`                                                      | `15`                         | Fastest REST price poll, however large the budget.                                                                            |
| `TD_SYMBOL_XAUUSD`                                                                 | `XAU/USD`                    | Twelve Data symbol behind the XAUUSD card.                                                                                    |
| `TD_SYMBOL_WTOIL`                                                                  | `WTI/USD`                    | Symbol behind the WTOIL card.                                                                                                 |
| `TD_SYMBOL_USTEC`                                                                  | `NDX`                        | Symbol behind the USTEC card.                                                                                                 |
| `TD_SYMBOL_BTCUSD`                                                                 | `BTC/USD`                    | Used only when `BTC_SOURCE=twelvedata`.                                                                                       |
| `BTC_SOURCE`                                                                       | `coinbase`                   | `coinbase`, `biquote`, `alltick` or `twelvedata`.                                                                             |
| `COINBASE_PRODUCT`                                                                 | `BTC-USD`                    | Coinbase product ID.                                                                                                          |
| `BIQUOTE_SYMBOL_DXY`, `_XAGUSD`, `_US500`, `_US10Y`, `_US2Y`                       | see `.env.example`           | biquote names for the context markets on the DXY, Correlations and Fed watch pages.                                           |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`                                           | —                            | Bot and chat for [Telegram alerts](#telegram-alerts). Both are needed to send.                                                |
| `TELEGRAM_ALERT_MIN_SEVERITY`, `TELEGRAM_ALERT_CATEGORIES`                         | `warning`, all               | Which server-side events go to Telegram: `info`/`warning`/`critical`; categories `execution,agent,platform,data,lifecycle`.   |
| `ISOBAR_PASSPHRASE`                                                                | —                            | Owner passphrase for Telegram, sync and the MT5 bridge; also locks synced data. `ALERT_PASSPHRASE` still works.               |
| `RUNNER_TICK_SECRET`                                                               | —                            | Lets a scheduler run the [always-on runner](#always-on-runner). Unset: no server runner.                                      |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`                                             | —                            | Upstash Redis for sync and the MT5 bridge (set by Vercel's Upstash integration). `UPSTASH_REDIS_REST_URL`/`_TOKEN` also work. |
| `GROQ_API_KEY`, `GROQ_MODEL`                                                       | —, best open model           | Free written brief; tried after Claude and Gemini.                                                                            |
| `GEMINI_API_KEY`, `GEMINI_MODEL`                                                   | —, newest Flash              | Free written brief; tried after Claude.                                                                                       |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`                                             | —, `claude-opus-5-5`         | Claude writes the brief first when set.                                                                                       |
| `BRIEF_REFRESH_MINUTES`                                                            | `30`                         | Minutes between written briefs.                                                                                               |
| `CALENDAR_PROVIDER`                                                                | `forexfactory`               | Calendar source.                                                                                                              |
| `CALENDAR_FF_URLS`                                                                 | this week + next week        | Comma-separated feed URLs. The first is required; later ones may not be published yet.                                        |
| `CALENDAR_REFRESH_SECONDS`                                                         | `900`                        | How often the server refetches the calendar.                                                                                  |
| `IDLE_SHUTDOWN_SECONDS`                                                            | `300`                        | How long after the last viewer leaves before upstream feeds close.                                                            |
| `LOG_LEVEL`                                                                        | `info`                       | `debug`, `info`, `warn` or `error`. Logs are JSON lines.                                                                      |
| `TWELVEDATA_REST_URL`, `TWELVEDATA_WS_URL`, `COINBASE_REST_URL`, `COINBASE_WS_URL` | provider URLs                | Overridable for tests and proxies.                                                                                            |

## Strategy scanner

The scanner runs in the browser on the chart's own candles, so it updates with every tick and costs no API calls. Each setup has a direction, a status (`Active`: conditions hold on the latest bar; `Watch`: forming or waiting for a trigger), entry, stop, target, reward-to-risk and the confirmations it found. Where a strategy has no structural target, the target is set at **1:3**. Detectors are pure functions in [`src/lib/strategies/`](src/lib/strategies/) with unit tests.

| Family   | Strategy                       | Rule as implemented                                                                                                                                                                                                                                                                                                                                              |
| -------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CRT      | Candle Range Theory            | A higher-timeframe candle (1H for 1m charts, 4H for 5m and 15m, daily from 5 PM New York for 1H) sets a range. The next candle trades beyond one end and closes back inside: trade toward the other end, stop beyond the sweep, 50% as first objective. Confirmed by a lower-timeframe CHoCH or FVG after the sweep, a kill zone and higher-timeframe structure. |
| ICT      | Silver Bullet                  | First fair value gap formed inside 3–4 AM, 10–11 AM or 2–3 PM New York; entry at its midpoint, target the nearest liquidity.                                                                                                                                                                                                                                     |
| ICT      | Judas swing                    | After midnight New York, price runs the Asian range (8 PM–midnight) on one side and returns inside: fade the false move toward the other side.                                                                                                                                                                                                                   |
| ICT      | Fibonacci OTE                  | 62–79% retracement of the last swing leg (70.5% entry), stop beyond the leg's origin, target the −27% extension.                                                                                                                                                                                                                                                 |
| Playbook | Liquidity Sweep + MSS          | 15M setup, 5M entry. A 15M wick through a swing high or low that closes back inside, then a 5M market structure shift (a close through the last 5M swing the other way). Stop beyond the sweep, target **1:3**.                                                                                                                                                  |
| Playbook | Previous Day High/Low Reversal | 15M setup, 5M entry. A 15M candle runs the previous New York day's high or low and closes back inside, then the 5M chart turns (a structure shift or a close beyond the rejection candle). Stop beyond the run, target the day's middle or the nearest swing, kept between **1:2 and 1:4**.                                                                      |
| Playbook | Supply and Demand              | 4H zones, 1H confirmation. A 4H base candle followed by an impulse of at least 1.2 ATR marks a zone until a 4H close goes through it. A 1H candle that taps the zone and closes back out is the entry; stop beyond the zone, target the opposite zone or swing, kept between **1:2 and 1:4**.                                                                    |
| SMC      | Liquidity sweep + BOS          | A wick through a swing high or low that closes back inside, then a break of structure the other way.                                                                                                                                                                                                                                                             |
| SMC      | Fair value gap / inverse FVG   | Three-candle imbalances with their state (open, tapped, filled, inverted). Retest of an open gap with the trend; an inverted gap flips to support or resistance.                                                                                                                                                                                                 |
| SMC      | Order block                    | The last opposite candle before a break of structure, until price closes through it.                                                                                                                                                                                                                                                                             |
| Trend    | VWAP + EMA                     | EMA 20 above EMA 50 and price above session VWAP (or the reverse), entry on a pullback to the EMA 20.                                                                                                                                                                                                                                                            |
| Momentum | Bollinger squeeze              | Band width in its tightest 20% of the last 120 bars, then a close outside the bands.                                                                                                                                                                                                                                                                             |
| Breakout | London breakout, ORB           | Holding outside the Asian range during London, with the daily trend; close outside the 9:30–9:45 New York opening range. (The [London range breakout](#desk-plans) desk plan is a separate, stricter version.)                                                                                                                                                   |
| Reversal | RSI divergence                 | Higher high with lower RSI (or the reverse) on the last two swings: a warning, not an entry.                                                                                                                                                                                                                                                                     |

Context shown above the list: market structure on the chart timeframe and the CRT timeframe, premium or discount against the New York midnight open, and the current or next kill zone. Levels drawn on the chart: CRT high, low and 50%, nearby FVGs, equal highs and lows, OTE, equilibrium, VWAP, the Asian and opening ranges.

These are mechanical readings of price patterns, not signals to trade. Backtest and forward-test any strategy before risking money on it.

**Strategy analytics** lists all 22 strategies as cards, trades or not: the three playbook setups first, then the four [desk plans](#desk-plans), then the scanner's fifteen, then Manual and any imported strategy names once they have trades. The strategy filter on the performance pages offers the same list. Clicking one filters the page and shows its gold chart at the bottom, with timeframe tabs (5M to 1D) on the chart, its live setup's entry, stop and target, and its closed paper trades as entry arrows and exit dots.

### Paper trading rules

- **Every paper trade is 0.50 lot**, whoever opens it: the bot, a signal, the sizing page or the desk. The runner's [desk plans](#desk-plans) are the exception: they size each trade by risk. The sizing page still works out the lot size your risk setting would give, and shows what 0.50 lot risks at your stop. Backtests default to 0.50 lot too (leave the field blank to size by risk).
- **Trade sequence rule**, per IST day, on paper trades only (MT5 and imported trades don't count). The third trade waits until the first two have closed:
  - two wins in a row: no third trade, and anything still open closes once it is **1R** in profit;
  - two losses in a row: a third trade is allowed, and when it closes every trade closes, whatever it did;
  - one win and one loss: a third trade is allowed, whatever the P&L.
- The rule is a risk guard check, so it shows on the Risk guard page, blocks the bot and every manual entry, and can be switched off in Guard settings.

## Running on free plans

**biquote** (default) needs no key and has no published per-minute limit on its stream.

**AllTick free plan:** one WebSocket connection per token (a second connection, such as a dev server on the same token, is cut off), at most 5 symbols, REST once every 10 seconds and 1,000 calls a day. Isobar uses the REST budget only for chart history and the daily reference price; live ticks keep the cached bars current.

**Finnhub free plan:** 60 calls a minute. Isobar makes one call per category per minute (3 by default).

### Twelve Data free plan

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

### Container (recommended)

Isobar works best as a **long-running Node.js process**: one hub keeps the upstream connections and fans them out over SSE. Any container host works (Docker, Fly.io, Railway, Render, a VM).

```bash
docker build -t isobar .
docker run -p 3000:3000 --env-file .env.local isobar
```

The image is a multi-stage build on `node:22-alpine` that runs the Next.js standalone server as a non-root user, with a health check on `/api/health`. Secrets are passed at runtime and never baked into the image.

### Vercel

The app deploys to Vercel as is (import the repository, add the environment variables, deploy). It is built for it in two ways: `/api/stream` declares `maxDuration = 300`, and on Vercel each browser stream is handed over to a fresh connection after 280 seconds (`STREAM_ROTATE_SECONDS`) so the feed never shows a gap. Trade-offs to know:

- **Each function instance opens its own upstream connections.** Fine for biquote and Coinbase; **don't use AllTick's free plan on Vercel**, since it allows one connection per token.
- **Idle instances shut down**, so the first viewer after a quiet spell waits a moment while feeds reconnect.
- Function duration counts toward your plan's usage while a tab is open. Use a container host if you want one shared connection and no rotation.

**Scaling:** run **one instance**, or one per region. Each instance keeps its own upstream connections and credit budget, so with N instances set each one's Twelve Data share to 1/N.

**Reverse proxies:** SSE responses are sent with `Cache-Control: no-transform` and `X-Accel-Buffering: no`. Make sure your proxy doesn't buffer `/api/stream`, and that its idle timeout is longer than the 15-second ping.

## HTTP API

| Endpoint                               | Returns                                                                                                                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/stream`                      | `text/event-stream`. Starts with `snapshot` (all instruments), then `update` per change (at most 10 per second per symbol), a `ping` every 15 seconds and `rotate` before a planned hand-over.                                                                       |
| `GET /api/candles?symbol=XAUUSD&tf=5m` | `{ candles, source, fetchedAt, stale, error? }`. `tf` is one of `1m`, `5m`, `15m`, `1h`, `1d`.                                                                                                                                                                       |
| `GET /api/markets`                     | Context markets (DXY, silver, S&P 500, US 10Y and 2Y): latest price and daily history, or why there is no feed.                                                                                                                                                      |
| `GET /api/alerts/telegram`             | `{ configured, passphraseSet }`. Never returns the token, chat id or passphrase.                                                                                                                                                                                     |
| `POST /api/alerts/telegram`            | Relays `{ title, message, time? }` to Telegram. Needs the `x-isobar-passphrase` header. Rate-limited.                                                                                                                                                                |
| `GET /api/owner`                       | Checks the `x-isobar-passphrase` header. Wrong guesses count towards the lockout.                                                                                                                                                                                    |
| `GET, PUT, DELETE /api/sync`           | The encrypted sync copy. `GET ?since=<version>` returns data only if it changed; `PUT { base, data }` writes only if `base` is still current (else `409`). Owner only.                                                                                               |
| `GET /api/mt5`                         | The bridge's last report (`?deals=1` adds closed deals). Owner only.                                                                                                                                                                                                 |
| `POST, DELETE /api/mt5/token`          | Makes a bridge token (shown once) or disconnects the bridge. Owner only.                                                                                                                                                                                             |
| `POST /api/mt5/push`                   | Heartbeat from the EA (`X-Bridge-Token`): account, positions, new deals. May answer with a history request.                                                                                                                                                          |
| `GET, POST, DELETE /api/mt5/history`   | History downloads: the owner asks (`{ tf, bars }`), the EA uploads chunks, the browser fetches and clears them.                                                                                                                                                      |
| `GET /api/agent`                       | `{ providers }`: which AI providers have a key.                                                                                                                                                                                                                      |
| `POST /api/agent`                      | One agent reply to `{ messages, context }`: `{ reply, proposals, tools, provider, model }`. With `stream: true`, newline-delimited JSON: `provider`, `tool`, `text` (the next words) and `reset` events, then `done` or `error`. Owner only; 12 a minute, 300 a day. |
| `GET /api/brief`                       | The shared written brief: `{ provider, model, narrative, price, writtenAt, nextAt, error? }`.                                                                                                                                                                        |
| `GET /api/calendar`                    | `{ events, source, fetchedAt, stale, hasActuals, error? }`. Times are epoch milliseconds (UTC).                                                                                                                                                                      |
| `GET /api/news`                        | `{ items, source, fetchedAt, stale, configured, error? }`. Each item has `headline`, `source`, `url`, `time` and market `tags`.                                                                                                                                      |
| `GET, PUT /api/runner`                 | The always-on runner: `GET` returns its trades, signals, log and alerts; `PUT` sends the runner's settings and a compact account copy. Owner only.                                                                                                                   |
| `POST /api/runner/tick`                | One pass of the always-on runner. Needs `Authorization: Bearer <RUNNER_TICK_SECRET>`.                                                                                                                                                                                |
| `GET, POST /api/review`                | The daily strategy review: `GET` (owner) returns the latest report, the one before it and the stored history's months; `POST` (tick secret) stores a report.                                                                                                         |
| `GET /api/releases`                    | The app's merged pull requests (number, title, date, area) for the build timeline, cached for six hours. Public.                                                                                                                                                     |
| `GET, PUT /api/review/bars`            | Gold's 5M history by month: `GET` lists months, `GET ?month=YYYY-MM` returns `time,open,high,low,close` lines (owner or tick secret); `PUT ?month=` adds bars (owner).                                                                                               |
| `GET /api/health`                      | Liveness, transports per symbol, REST poll interval, credit usage, and whether the store, the passphrase and the AI brief are set up. Contains no secrets. With `x-isobar-passphrase` it also lists which keys are set, Telegram and the runner's last checks.       |

Types for these payloads live in [`src/lib/types.ts`](src/lib/types.ts).

## Project structure

```
src/
├── app/
│   ├── api/                 # stream (SSE), candles, markets, calendar, news, alerts/telegram, sync, mt5, brief, owner, health
│   ├── <page>/page.tsx      # one route per sidebar page
│   ├── layout.tsx           # fonts, metadata, app shell
│   └── page.tsx             # Gold overview
├── components/
│   ├── dashboard/           # header, tickers, news band, live chart, strategy scanner, news, sessions, paper desk, calendar
│   ├── pages/               # the sidebar pages
│   ├── shell/               # sidebar and drawer, page primitives, charts, the paper engine
│   └── ui/                  # shadcn/ui primitives (new-york style)
├── hooks/                   # SSE stream context, shared clock, calendar polling, local stores, sync engine, MT5 bridge
├── lib/                     # shared, framework-free logic: types, candles, IST time, sessions, desk and risk maths, analysis, backtest, CSV, sync merge and encryption, MT5 deal pairing, bar import, history store
│   └── strategies/          # CRT, ICT, SMC, trend and momentum detectors
├── server/                  # server-only: env, hub, provider clients (biquote, AllTick, Twelve Data, Coinbase), news, calendar, Telegram, store, owner passphrase, MT5, AI brief
└── instrumentation.ts       # graceful SSE shutdown on SIGTERM
public/downloads/            # IsobarBridge.mq5, the read-only MT5 Expert Advisor
tests/
├── unit/                    # Vitest
└── e2e/                     # Playwright, plus mock/upstream.mjs (every upstream)
```

## Testing

```bash
npm test                 # unit tests (Vitest)
npm run build
npm run test:e2e         # Playwright end-to-end tests
npm run lint && npm run typecheck && npm run format:check
```

The end-to-end suite starts a local **mock of every upstream** (biquote REST and SignalR, Twelve Data, Coinbase, Finnhub, the calendar feed, Gemini) and two app servers. The live one uses an in-memory store, so sync between two browsers, the MT5 bridge (with a simulated EA), history import and the written brief all run end to end. One is wired to the mock to test the live path. The other has no key and a failing calendar, to prove each widget shows a degraded state instead of numbers. Tests never touch real providers or spend credits.

CI (`.github/workflows/ci.yml`) runs lint, typecheck, format check, unit tests, the build and the end-to-end tests on every push and pull request.

## Troubleshooting

| Symptom                                                 | Likely cause                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Card shows `biquote quotes none of …`                   | biquote doesn't list any of the names in `BIQUOTE_SYMBOL_*`, or it is down. Check a name at `https://biquote.io/api/NAME`.           |
| Card shows `AllTick refused …`                          | The code isn't in AllTick's list or your plan. Set `ALLTICK_CODE_*` to the code from AllTick's product list.                         |
| AllTick cards keep reconnecting                         | Another process is using the token's one WebSocket (for example a second dev server).                                                |
| News shows `No feed`                                    | `FINNHUB_API_KEY` isn't set.                                                                                                         |
| Card shows `No feed: Server has no Twelve Data API key` | `TWELVEDATA_API_KEY` isn't set in the server's environment.                                                                          |
| Card shows `No feed: Not on this Twelve Data plan`      | The symbol isn't covered by the plan. See [free plan](#running-on-free-plans). Change `TD_SYMBOL_*` or upgrade.                      |
| Card shows `Delayed` with an age such as `6m ago`       | REST polling on a small budget. This is expected on the free plan.                                                                   |
| Prices stop and show `Stale`                            | The per-minute or daily credit share is used up, or the account limit was hit by the other app. Check `/api/health` → `hub.credits`. |
| Every widget shows `Disconnected`                       | The browser lost the app server. It reconnects automatically.                                                                        |
| Alert center says Telegram is not set up                | `TELEGRAM_BOT_TOKEN` or `TELEGRAM_CHAT_ID` isn't set on the server, or the app wasn't redeployed after setting them.                 |
| Telegram test says `Wrong passphrase`                   | The passphrase typed doesn't match `ISOBAR_PASSPHRASE`. After 10 wrong tries from one address it is locked there for 10 minutes.     |
| Sync or MT5 says no store is set up                     | Add Upstash Redis from the Vercel Marketplace (or set `UPSTASH_REDIS_REST_*`) and redeploy.                                          |
| Sync says the passphrase can't open the synced data     | The copy was saved with another passphrase. Save the current one on every device, or press **Replace server copy**.                  |
| MT5 Experts tab shows error 4060 or 4014                | The Isobar address isn't in **Tools → Options → Expert Advisors → Allow WebRequest**.                                                |
| MT5 bridge says `Not reporting`                         | MT5 is closed, the EA isn't on a chart, AutoTrading settings block EAs, or the token was replaced.                                   |
| Written brief says the free-tier quota was reached      | Add a second free key (`GROQ_API_KEY` or `GEMINI_API_KEY`) so the other writes it, or raise `BRIEF_REFRESH_MINUTES` to use less.     |
| Calendar shows `Stale` or `unavailable`                 | The free calendar feed is down or rate-limiting. The last good copy is served while it retries.                                      |

## Security

- API keys live in server environment variables only. They're read in `server-only` modules, sent as headers where the provider allows (Twelve Data, Finnhub, AllTick REST) and never logged. Where a provider requires the key in a WebSocket URL, that URL is never logged either.
- `.env*` files are git-ignored except `.env.example`.
- Paper trades, the journal and the rulebook stay in the browser's `localStorage`. With sync on, the server stores only an AES-GCM ciphertext made in the browser from your passphrase.
- One owner passphrase guards Telegram, sync and the MT5 bridge: compared in constant time, with a lockout after 10 wrong tries in 10 minutes from one address, or 100 from everyone. Keys & config warns if it is shorter than 16 characters.
- The runner-tick job's log on GitHub is public for a public repository, so it prints only whether the tick worked, never the bot's trades or risk state.
- The MT5 bridge is read-only by construction (no trade calls in the EA, no order endpoint in Isobar). Its token is random, shown once and stored only as a SHA-256 hash; history uploads expire after six hours.
- The AI brief is written server-side from computed market data only, cached and shared; no visitor input reaches the model.
- The AI agent is owner-only and rate-limited. It has no tool that trades or sets anything: it returns suggestions, and only your click in the browser acts on them.
- Telegram: the bot token and chat id are server-only. The relay needs a passphrase (compared in constant time), is rate-limited and locks out repeated wrong guesses.
- Default security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy` and `Permissions-Policy`.

To report a security issue, please open a private advisory on GitHub rather than a public issue.

## Roadmap

- [ ] Calendar provider with actual figures (paid; adapter in `src/server/calendar/`)
- [x] Backtesting strategies over the app's candles, with costs, replay and version compare
- [x] Backtest candle checks, data ids, extra measures and an out-of-sample split
- [x] Send a setup to the paper account with risk sizing
- [x] Alerts around high-impact releases, with Telegram delivery
- [x] Longer backtest history: MT5 bridge download and CSV import (MT5, HistData, Dukascopy)
- [x] Read-only MT5 bridge: account, positions and closed trades
- [x] Written market brief: Groq or Gemini free, Claude optional, with fallback between them
- [x] Sync between devices, end-to-end encrypted
- [x] AI agent: market chat, trades and alerts you confirm, trade review
- [x] Strategy runner with per-strategy daily rules, and a calendar P&L report
- [x] Trade rules checked in code before every order, and a Discipline page
- [x] Run the strategy runner on the server, so it trades with no tab open
- [x] Desk plans: trend pullback, London range breakout and daily breakout swing, with risk sizing, half off at 2R, trailing stops and a US news blackout
- [x] Turtle 55/20 desk plan; NY opening range and NR7 breakouts as backtest-only plans
- [ ] Chat with the agent from Telegram
- [ ] Shared credit budget in the store so several instances can split one Twelve Data budget

## Contributing

1. Branch from `main`.
2. Keep `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e` green.
3. Don't add placeholder or simulated values to the UI. Show a status instead.
4. Open a pull request describing the change and how you checked it.

## Disclaimer

For information and paper trading only. Market data may be delayed, incomplete or wrong. Nothing here is investment advice. biquote prices are CFD quotes from a broker feed, not exchange data. Twelve Data's free plan is licensed for non-commercial use; review your data providers' terms before any commercial use.

## License

[MIT](LICENSE) © 2026 CodeMuscle. The license covers this code only: market data, news and calendars stay under their providers' own terms.
