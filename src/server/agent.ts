import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import {
  AGENT_SYMBOLS,
  reviewTrades,
  tradePath,
  type AgentContext,
  type AgentMessage,
  type AgentProvider,
  type AgentReply,
  type AgentStreamEvent,
  type OpsContext,
  type Proposal,
  type TradeFocus,
} from "@/lib/agent";
import type { AiProvider } from "@/lib/ai-brief";
import { validateLevels } from "@/lib/desk";
import { instrumentMeta } from "@/lib/instruments";
import { PAPER_LOTS } from "@/lib/sequence";
import { checkTradeRules, ruleBlock } from "@/lib/trade-rules";
import { runStrategies } from "@/lib/strategies";
import { dailyTrend } from "@/lib/strategies/indicators";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { InstrumentId, Timeframe } from "@/lib/types";
import {
  aiProviders,
  gatherFacts,
  geminiCandidates,
  geminiFetch,
  groqCandidates,
  groqFetch,
  ProviderError,
} from "./ai-brief";
import { getCalendar } from "./calendar/service";
import { env } from "./env";
import { kvStatus } from "./kv";
import { ownerPassphrase } from "./owner";
import { telegramStatus } from "./telegram";
import { hub } from "./hub";
import { logger, redact } from "./log";
import { notify, notifyStatus, openIncident, resolveIncident } from "./notify";
import { getNews } from "./news/service";

const log = logger("agent");

/** Most tool rounds in one reply; the last round must answer in words. */
const MAX_ROUNDS = 6;

// ---------- rate cap (one owner, so one shared budget per server instance) ----------

const PER_MINUTE = 12;
const PER_DAY = 300;
const g = globalThis as unknown as { __agentHits?: number[] };
const hits: number[] = (g.__agentHits ??= []);

/** Null when another request may run now; otherwise why not. Records the request when allowed. */
export function agentRateLimit(now = Date.now()): string | null {
  while (hits.length && now - hits[0] >= 24 * 3600_000) hits.shift();
  if (hits.length >= PER_DAY) return "The agent's daily limit is used up; it resets within 24 hours";
  if (hits.filter((t) => now - t < 60_000).length >= PER_MINUTE) return "Too many questions this minute; wait a moment";
  hits.push(now);
  return null;
}

/** For tests. */
export function resetAgentRateLimit() {
  hits.length = 0;
}

// ---------- tools ----------

interface ToolDef {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required: string[] };
}

const symbolParam = {
  type: "string",
  enum: [...AGENT_SYMBOLS],
  description: "XAUUSD gold, BTCUSD bitcoin, WTOIL oil, USTEC Nasdaq 100",
};
const noParams = { type: "object" as const, properties: {}, required: [] };

export const TOOLS: ToolDef[] = [
  {
    name: "get_market_snapshot",
    description:
      "Live prices for gold, bitcoin, oil and the Nasdaq 100: price, change, spread, feed state and quote time.",
    parameters: noParams,
  },
  {
    name: "get_gold_analysis",
    description:
      "The rule-based gold (XAUUSD) read across 15m, 1h, 4h and 1d: trend, indicators, levels, bull and bear scenarios, upcoming events and recent headlines.",
    parameters: noParams,
  },
  {
    name: "get_key_levels",
    description:
      "Gold support and resistance: previous day high and low, session levels, swing highs and lows, order blocks.",
    parameters: noParams,
  },
  {
    name: "get_calendar",
    description: "Economic events in the next few days with impact, forecast and previous figures. Times in IST.",
    parameters: {
      type: "object",
      properties: { hours: { type: "number", description: "How far ahead to look, 1 to 168 hours. Default 48." } },
      required: [],
    },
  },
  {
    name: "get_news",
    description: "Recent market headlines, newest first, optionally only those about one instrument.",
    parameters: { type: "object", properties: { symbol: symbolParam }, required: [] },
  },
  {
    name: "get_signals",
    description:
      "Setups the strategy scanner finds on gold right now (CRT, ICT, SMC, trend, momentum, breakout, reversal), with entry, stop, target, reward-to-risk and confirmations.",
    parameters: {
      type: "object",
      properties: { timeframe: { type: "string", enum: ["5m", "15m", "1h"], description: "Default 15m." } },
      required: [],
    },
  },
  {
    name: "get_paper_account",
    description:
      "The owner's paper account: balance, equity, today's result, open positions with their ids, the risk lock, the trade sequence rule and price alerts already set.",
    parameters: noParams,
  },
  {
    name: "get_trade_review",
    description:
      "Statistics over the owner's closed paper trades: win rate, expectancy, profit factor, losing streaks, trades without a stop, and results by side, strategy, session, weekday and instrument. Use it for reviews and coaching.",
    parameters: {
      type: "object",
      properties: { days: { type: "number", description: "Only trades closed in the last N days. Omit for all." } },
      required: [],
    },
  },
  {
    name: "propose_trade",
    description:
      "Suggest a paper trade. It is NOT placed: the owner sees a card and must confirm it. It fills at the live price, 0.5 lot. Stop and target are required and must sit on the right sides of the current price.",
    parameters: {
      type: "object",
      properties: {
        symbol: symbolParam,
        side: { type: "string", enum: ["buy", "sell"] },
        stop: { type: "number", description: "Stop-loss price" },
        target: { type: "number", description: "Take-profit price" },
        strategy: { type: "string", description: "Short name of the setup, if any" },
        reason: { type: "string", description: "One or two sentences on why, for the card" },
      },
      required: ["symbol", "side", "stop", "target", "reason"],
    },
  },
  {
    name: "check_trade_rules",
    description:
      "Checks a possible paper trade against the owner's configured per-trade rules (stop required, minimum reward-to-risk, maximum risk per trade) at the live price, and returns the risk guard's account limits. The results are computed in code and are final: explain them, never override them.",
    parameters: {
      type: "object",
      properties: {
        symbol: symbolParam,
        side: { type: "string", enum: ["buy", "sell"] },
        stop: { type: "number", description: "Stop-loss price, if any" },
        target: { type: "number", description: "Take-profit price, if any" },
      },
      required: ["symbol", "side"],
    },
  },
  {
    name: "propose_close",
    description: "Suggest closing one open paper position. It is NOT closed until the owner confirms the card.",
    parameters: {
      type: "object",
      properties: {
        position_id: { type: "string", description: "The id from get_paper_account" },
        reason: { type: "string" },
      },
      required: ["position_id", "reason"],
    },
  },
  {
    name: "propose_price_alert",
    description:
      "Suggest a price alert that fires once when the price crosses a level (and goes to Telegram if the owner has that on). It is NOT set until the owner confirms the card.",
    parameters: {
      type: "object",
      properties: {
        symbol: symbolParam,
        direction: {
          type: "string",
          enum: ["above", "below"],
          description: "Fire when price rises above or falls below",
        },
        price: { type: "number" },
        note: { type: "string", description: "Short note shown with the alert" },
      },
      required: ["symbol", "direction", "price"],
    },
  },
];

const SYSTEM = `You are Isobar's trading assistant for one trader in India who trades spot gold (XAUUSD) intraday on a paper account, and watches bitcoin, oil and the Nasdaq 100.
Today is ${"{{now}}"}. Times are IST.

How you work:
- Use the tools for every number. Never invent or estimate a price, level, figure, event or statistic; if a tool has no data, say so plainly.
- Prices can move while you answer; quote them as "around" and with the time the tool gave.
- You cannot place, change or close trades or set alerts. You can only propose them with the propose_ tools; the trader confirms or dismisses each card. Never say a trade is placed or an alert is set.
- Propose a trade only when the trader asks for one or clearly agrees. Every proposal needs a stop and a target from the analysis, and a reason. Mention the risk lock or the sequence rule if they block new trades.
- Risk checks are done in code and are final. When the trader asks whether a setup is allowed, or why something was refused, call check_trade_rules or get_paper_account and explain the result with the configured threshold and the measured number (for example: "the rule needs at least 1:2; this setup gives about 1:1.3"). Never suggest getting round a rule, and don't call a trade emotional; name the rule it breaks.
- For reviews and coaching, use get_trade_review and get_paper_account, name concrete patterns with their numbers, and give two or three specific, practical changes. Be honest and kind.
- This is information and practice on a paper account, not financial advice. Do not hype or predict with certainty.
- Write in plain British English. Keep answers short: a few sentences or a short list. Use **bold** sparingly; no tables, no headings.`;

/** Added to the system prompt for a conversation about one trade. */
const TRADE_SYSTEM = `This conversation is about one trade. Call get_trade_detail before you answer anything about it, and get_trade_path for how it moved.
- Keep three things apart and label them: what is recorded (from get_trade_detail), what is calculated (from get_trade_path or get_similar_trades), and your own interpretation. Never present something that isn't recorded as if it were; say plainly when it isn't.
- For an open trade, describe where it stands without judging the outcome early.
- Never call a setup high probability or give a success percentage unless get_similar_trades has enough trades to back it, and then quote the numbers.
- When asked for a first summary, use these short sections, each a sentence or two or a few bullets, with the section name in **bold**: Overview, Why it was taken, Entry, Management, Outcome, What could be better, Lessons.`;

/** Added to the system prompt for a conversation about the app's health and the bot's activity. */
const OPS_SYSTEM = `This conversation is about how the app itself is running: price feeds, the AI providers, Telegram delivery, open incidents, the bot, the strategy runner, alerts and refused orders.
- Call get_system_health for the server's view and get_activity_log for what this browser recorded, before you answer.
- Keep apart what is recorded (with its time), what the tools report now, and your interpretation. If a log doesn't cover something, say so; never fill a gap with a guess.
- Server-side checks run only while the server is running, and the activity log covers only this browser. Say so when it matters.
- Never ask for, repeat or guess keys, tokens, chat ids or the passphrase.
- For a problem, say what happened, when, what it affected, whether it is still open, and the next practical step.`;

const fmt = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));
const ist = (ms: number) => `${formatIstDay(ms)} ${formatIstTime(ms)} IST`;

interface ToolContext {
  ctx: AgentContext;
  proposals: Proposal[];
  now: number;
  focus?: TradeFocus;
  ops?: OpsContext;
}

/** The per-trade rules for a possible order, from the browser's settings and the account balance. */
function rulesFor(
  ctx: AgentContext,
  symbol: InstrumentId,
  side: 1 | -1,
  price: number,
  stop: number | null,
  target: number | null,
) {
  return checkTradeRules(
    { side, price, stop, target, lots: PAPER_LOTS, multiplier: instrumentMeta(symbol).lotMultiplier },
    ctx.guard.rules,
    ctx.account.balance,
  );
}

function describeRules(r: AgentContext["guard"]["rules"]) {
  return {
    stopRequired: r.requireStop,
    minimumRewardToRisk: r.minRR > 0 ? `1:${r.minRR}` : "off",
    maximumRiskPerTrade: r.maxRiskPct > 0 ? `${r.maxRiskPct}% of balance` : "off",
  };
}

function livePrice(symbol: InstrumentId): { price: number } | { error: string } {
  const s = hub()
    .snapshot()
    .find((x) => x.id === symbol);
  if (!s || s.price === null) return { error: `No price for ${symbol} right now` };
  if (s.state !== "live" && s.state !== "delayed")
    return { error: `${symbol} has no live price (${s.state}); a trade can't be proposed now` };
  return { price: s.price };
}

const str = (v: unknown, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN);
const isSymbol = (v: unknown): v is InstrumentId =>
  typeof v === "string" && (AGENT_SYMBOLS as readonly string[]).includes(v);

/** Runs one tool. Returns what the model reads back: JSON, or an error it can fix. */
export async function runTool(name: string, args: Record<string, unknown>, t: ToolContext): Promise<unknown> {
  const { ctx, now } = t;
  switch (name) {
    case "get_market_snapshot":
      return hub()
        .snapshot()
        .map((s) => ({
          symbol: s.id,
          price: fmt(s.price),
          changePct: s.price !== null && s.reference ? fmt(((s.price - s.reference) / s.reference) * 100) : null,
          changeFrom: s.referenceLabel,
          spread: fmt(s.spread ?? null),
          feed: s.state,
          marketOpen: s.marketOpen,
          quoteTime: s.updatedAt ? ist(s.updatedAt) : null,
        }));
    case "get_gold_analysis": {
      const got = await gatherFacts(now);
      return "error" in got ? { error: got.error } : { facts: got.facts };
    }
    case "get_key_levels": {
      const [h1, d1] = await Promise.all([hub().getCandles("XAUUSD", "1h"), hub().getCandles("XAUUSD", "1d")]);
      if (h1.candles.length < 60) return { error: h1.error ?? "Not enough gold candles yet" };
      const prev = d1.candles.length >= 2 ? d1.candles[d1.candles.length - 2] : null;
      const res = runStrategies({
        candles: h1.candles,
        tf: "1h",
        decimals: 2,
        prevDay: prev,
        dailyTrend: dailyTrend(d1.candles, Math.floor(now / 1000)),
      });
      return {
        price: fmt(h1.candles[h1.candles.length - 1].close),
        previousDay: prev ? { high: fmt(prev.high), low: fmt(prev.low) } : null,
        levels: res.levels.slice(0, 24).map((l) => ({ price: fmt(l.price), label: l.label })),
        trend1h: res.context.trend,
      };
    }
    case "get_calendar": {
      const hours = Math.min(168, Math.max(1, num(args.hours) || 48));
      const cal = await getCalendar().catch(() => null);
      if (!cal) return { error: "The calendar is unavailable" };
      return cal.events
        .filter((e) => e.time >= now - 3600_000 && e.time <= now + hours * 3600_000 && e.impact !== "low")
        .slice(0, 40)
        .map((e) => ({
          time: ist(e.time),
          currency: e.currency,
          title: e.title,
          impact: e.impact,
          forecast: e.forecast,
          previous: e.previous,
          actual: e.actual,
        }));
    }
    case "get_news": {
      const news = await getNews().catch(() => null);
      if (!news) return { error: "News is unavailable" };
      const sym = isSymbol(args.symbol) ? args.symbol : null;
      return news.items
        .filter((n) => !sym || (n.tags as string[]).includes(sym))
        .slice(0, 12)
        .map((n) => ({ time: ist(n.time), source: n.source, headline: n.headline }));
    }
    case "get_signals": {
      const tf: Timeframe = args.timeframe === "5m" || args.timeframe === "1h" ? args.timeframe : "15m";
      const [c, d1] = await Promise.all([hub().getCandles("XAUUSD", tf), hub().getCandles("XAUUSD", "1d")]);
      if (c.candles.length < 60) return { error: c.error ?? "Not enough gold candles yet" };
      const prev = d1.candles.length >= 2 ? d1.candles[d1.candles.length - 2] : null;
      const res = runStrategies({
        candles: c.candles,
        tf,
        decimals: 2,
        prevDay: prev,
        dailyTrend: dailyTrend(d1.candles, Math.floor(now / 1000)),
      });
      return {
        timeframe: tf,
        price: fmt(c.candles[c.candles.length - 1].close),
        trend: res.context.trend,
        higherTimeframeTrend: res.context.htfTrend,
        killZone: res.context.killZone,
        setups: res.setups.slice(0, 10).map((s) => ({
          strategy: s.strategy,
          direction: s.direction,
          status: s.status,
          found: ist(s.time * 1000),
          entry: fmt(s.entry),
          stop: fmt(s.stop),
          target: fmt(s.target),
          rewardToRisk: fmt(s.rr),
          reason: s.reason,
          confirmations: s.confirmations,
        })),
      };
    }
    case "get_paper_account":
      return {
        ...ctx.account,
        open: ctx.open.map((p) => ({ ...p, openedAt: ist(p.openedAt), side: p.side > 0 ? "buy" : "sell" })),
        riskLock: ctx.guard.lock,
        sequenceRule: ctx.guard.sequenceRule ? ctx.guard.sequence : "off",
        riskGuard: { automatedEntriesBlocked: ctx.guard.block, limits: ctx.guard.checks },
        tradeRules: describeRules(ctx.guard.rules),
        priceAlerts: ctx.priceAlerts,
        telegram: ctx.telegram ? "on" : "off",
      };
    case "get_trade_detail": {
      if (!t.focus) return { error: "This conversation is not about one trade" };
      const x = t.focus.trade;
      const risk = x.stop !== null ? Math.abs(x.entry - x.stop) : null;
      const reward = x.target !== null ? Math.abs(x.target - x.entry) : null;
      return {
        ...x,
        side: x.side > 0 ? "buy" : "sell",
        openedAt: ist(x.openedAt),
        closedAt: x.closedAt ? ist(x.closedAt) : undefined,
        heldMinutes: Math.round(((x.closedAt ?? now) - x.openedAt) / 60_000),
        plannedRewardToRisk: risk && reward ? fmt(reward / risk) : null,
        riskInMoney: risk !== null ? fmt(risk * x.lots * x.multiplier) : null,
        events: t.focus.events.map((e) => ({ time: ist(e.time), text: e.text })),
        notRecorded:
          "Changes to the stop or target after entry, the signal's indicator values at entry, and the price the setup asked for are not stored for this trade.",
      };
    }
    case "get_trade_path": {
      if (!t.focus) return { error: "This conversation is not about one trade" };
      const path = await tradePathFor(t.focus, now);
      if (!path)
        return {
          error: "The server's candles don't reach back to when this trade was open, so its price path is unknown",
        };
      return {
        ...path,
        best: { price: fmt(path.best.price), time: ist(path.best.time) },
        worst: { price: fmt(path.worst.price), time: ist(path.worst.time) },
        note: "From candle highs and lows; the order of moves inside a candle is unknown.",
      };
    }
    case "get_similar_trades": {
      if (!t.focus) return { error: "This conversation is not about one trade" };
      const x = t.focus.trade;
      const limit = Math.min(20, Math.max(1, num(args.limit) || 5));
      const others = ctx.closed.filter((c) => !(c.openedAt === x.openedAt && c.entry === x.entry));
      const same = x.strategy ? others.filter((c) => c.strategy === x.strategy) : [];
      const pool = same.length ? same : others.filter((c) => c.symbol === x.symbol && c.side === x.side);
      if (!pool.length) return { error: "No other closed trades to compare with" };
      const review = reviewTrades(pool);
      return {
        matchedOn: same.length ? `strategy ${x.strategy}` : `${x.symbol} ${x.side > 0 ? "buys" : "sells"}`,
        summary: review && {
          trades: review.trades,
          winRate: review.winRate,
          net: review.net,
          expectancy: review.expectancy,
          profitFactor: review.profitFactor,
        },
        recent: [...pool]
          .sort((a, b) => b.closedAt - a.closedAt)
          .slice(0, limit)
          .map((c) => ({
            closedAt: ist(c.closedAt),
            side: c.side > 0 ? "buy" : "sell",
            entry: c.entry,
            exit: c.exit,
            pnl: fmt(c.pnl),
            reason: c.reason,
          })),
      };
    }
    case "get_trade_review": {
      const days = num(args.days);
      const closed = days > 0 ? ctx.closed.filter((c) => c.closedAt >= now - days * 86_400_000) : ctx.closed;
      const review = reviewTrades(closed);
      if (!review) return { error: "No closed paper trades in that period" };
      const recent = [...closed]
        .sort((a, b) => b.closedAt - a.closedAt)
        .slice(0, 12)
        .map((c) => ({
          symbol: c.symbol,
          side: c.side > 0 ? "buy" : "sell",
          entry: c.entry,
          exit: c.exit,
          stop: c.stop,
          target: c.target,
          pnl: fmt(c.pnl),
          strategy: c.strategy,
          closedBy: c.reason,
          opened: ist(c.openedAt),
          heldMinutes: Math.round((c.closedAt - c.openedAt) / 60_000),
        }));
      return { ...review, recent };
    }
    case "check_trade_rules": {
      if (!isSymbol(args.symbol)) return { error: "Unknown symbol" };
      const side = args.side === "buy" ? 1 : args.side === "sell" ? -1 : null;
      if (!side) return { error: "side must be buy or sell" };
      const stop = num(args.stop) > 0 ? num(args.stop) : null;
      const target = num(args.target) > 0 ? num(args.target) : null;
      const live = livePrice(args.symbol);
      if ("error" in live) return live;
      const levels = validateLevels(side, live.price, stop, target);
      const checks = rulesFor(ctx, args.symbol, side, live.price, stop, target);
      return {
        price: fmt(live.price),
        lots: PAPER_LOTS,
        levels: levels ?? "Stop and target are on the right sides of the price",
        tradeRules: checks.length
          ? checks.map((c) => ({ rule: c.label, required: c.rule, measured: c.value, passes: c.ok }))
          : "The trader has no per-trade rules switched on",
        passesTradeRules: !levels && checks.every((c) => c.ok),
        riskLock: ctx.guard.lock,
        automatedEntriesBlocked: ctx.guard.block,
        accountLimits: ctx.guard.checks,
        note: "Computed in code from the trader's settings. These checks decide; you only explain them.",
      };
    }
    case "propose_trade": {
      if (!isSymbol(args.symbol)) return { error: "Unknown symbol" };
      const side = args.side === "buy" ? 1 : args.side === "sell" ? -1 : null;
      if (!side) return { error: "side must be buy or sell" };
      const stop = num(args.stop);
      const target = num(args.target);
      if (!(stop > 0) || !(target > 0)) return { error: "stop and target must be prices" };
      const live = livePrice(args.symbol);
      if ("error" in live) return live;
      const bad = validateLevels(side, live.price, stop, target);
      if (bad) return { error: `${bad} (price is ${fmt(live.price)})` };
      if (Math.abs(stop - live.price) / live.price > 0.1) return { error: "The stop is more than 10% from the price" };
      if (ctx.guard.lock) return { error: `New trades are locked: ${ctx.guard.lock}. Tell the trader instead.` };
      const failed = ruleBlock(rulesFor(ctx, args.symbol, side, live.price, stop, target));
      if (failed)
        return {
          error: `Refused by the trader's trade rules, checked in code: ${failed}. Explain this to the trader with these numbers; do not propose a way round it.`,
        };
      const p: Proposal = {
        kind: "trade",
        id: crypto.randomUUID(),
        symbol: args.symbol,
        side,
        stop,
        target,
        price: live.price,
        strategy: str(args.strategy, 80) || undefined,
        reason: str(args.reason) || "Suggested by the agent",
      };
      t.proposals.push(p);
      return { shown: true, note: "The trader sees a card and must confirm. Nothing is placed yet." };
    }
    case "propose_close": {
      const pos = ctx.open.find((p) => p.id === args.position_id);
      if (!pos) return { error: "No open position has that id; call get_paper_account for the ids" };
      t.proposals.push({
        kind: "close",
        id: crypto.randomUUID(),
        positionId: pos.id,
        symbol: pos.symbol,
        reason: str(args.reason) || "Suggested by the agent",
      });
      return { shown: true, note: "The trader sees a card and must confirm. Nothing is closed yet." };
    }
    case "propose_price_alert": {
      if (!isSymbol(args.symbol)) return { error: "Unknown symbol" };
      const direction = args.direction === "above" || args.direction === "below" ? args.direction : null;
      const price = num(args.price);
      if (!direction || !(price > 0)) return { error: "direction must be above or below, with a price" };
      const s = hub()
        .snapshot()
        .find((x) => x.id === args.symbol);
      if (s?.price != null && (direction === "above" ? price <= s.price : price >= s.price))
        return { error: `Price is already ${direction} ${fmt(price)} (now ${fmt(s.price)}); it would fire at once` };
      t.proposals.push({
        kind: "alert",
        id: crypto.randomUUID(),
        symbol: args.symbol,
        direction,
        price,
        note: str(args.note, 120) || undefined,
      });
      return { shown: true, note: "The trader sees a card and must confirm. The alert is not set yet." };
    }
    case "get_system_health": {
      const ago = (ms: number | null | undefined) => (ms ? Math.max(0, Math.round((now - ms) / 1000)) : null);
      const n = notifyStatus();
      const h = hub().stats();
      return {
        checkedAt: ist(now),
        feeds: hub()
          .snapshot()
          .map((s) => ({
            symbol: s.id,
            state: s.state,
            marketOpen: s.marketOpen,
            lastQuote: s.updatedAt ? ist(s.updatedAt) : null,
            secondsSinceQuote: ago(s.updatedAt),
          })),
        feedServer: { running: h.running, browsersConnected: h.listeners, transports: h.transports },
        aiProviders: aiProviders().map((p) => ({
          provider: p,
          failuresLast10Min: (failures.get(p) ?? []).filter((x) => now - x < WINDOW_MS).length,
        })),
        telegram: {
          configured: telegramStatus().configured,
          minimumSeverity: n.minSeverity,
          categories: n.categories,
          openIncidents: n.incidents.map((i) => ({ ...i, since: ist(i.since) })),
          recentDeliveries: n.recent.slice(0, 12).map((d) => ({
            time: ist(d.time),
            title: d.title,
            severity: d.severity,
            status: d.status,
            ...(d.error ? { error: d.error.slice(0, 120) } : {}),
          })),
        },
        syncStore: kvStatus().configured ? "set up" : "not set up",
        ownerPassphrase: ownerPassphrase() ? "set" : "not set",
        note: "The server keeps these in memory: they cover this server instance since it last started.",
      };
    }
    case "get_activity_log": {
      if (!t.ops) return { error: "This conversation has no activity log; it is only sent for system conversations" };
      const line = (x: { time: number; level: string; msg: string }) => ({
        time: ist(x.time),
        level: x.level,
        text: x.msg,
      });
      const { bot, runner, alerts, refused } = t.ops;
      return {
        bot: { status: bot.status, autoTrade: bot.autoTrade, recent: bot.log.map(line) },
        strategyRunner: { on: runner.on, recent: runner.log.map(line) },
        alerts: alerts.map((a) => ({
          time: ist(a.time),
          type: a.type,
          text: a.message,
          telegram: a.telegram ?? "not sent",
        })),
        refusedOrders: refused.map((r) => ({ time: ist(r.time), symbol: r.symbol, reason: r.note })),
        note: "Recorded in the owner's browser, newest first. Only this browser's activity is here.",
      };
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

/** Tools for a conversation about the app's health and activity. */
export const OPS_TOOLS: ToolDef[] = [
  {
    name: "get_system_health",
    description:
      "The server's view now: each price feed's state and last quote, the AI providers and their recent failures, Telegram set-up, open incidents and recent Telegram deliveries. No secrets.",
    parameters: noParams,
  },
  {
    name: "get_activity_log",
    description:
      "What the owner's browser recorded: the bot's and the strategy runner's recent log lines, recent alerts with their Telegram delivery, and orders the checks refused.",
    parameters: noParams,
  },
];

// ---------- provider-neutral loop ----------

/** Tools for a conversation about one trade. */
export const TRADE_TOOLS: ToolDef[] = [
  {
    name: "get_trade_detail",
    description:
      "Everything recorded about the trade this conversation is about: instrument, side, size, entry, stop, target, times, strategy, timeframe, how it was opened, exit and P&L if closed, and the recorded events. Call it first.",
    parameters: noParams,
  },
  {
    name: "get_trade_path",
    description:
      "How price travelled while this trade was open, from the server's candles: best and worst price and when, peak profit, deepest drawdown, how much of the peak was given back, R multiples, and whether the stop or target was touched. Candle data, not ticks.",
    parameters: noParams,
  },
  {
    name: "get_similar_trades",
    description:
      "Other closed paper trades with the same strategy, or else the same instrument and side, newest first, with their results and a summary, to compare this trade against.",
    parameters: {
      type: "object",
      properties: { limit: { type: "number", description: "How many, 1 to 20. Default 5." } },
      required: [],
    },
  },
];

const TF_MS = { "5m": 3e5, "15m": 9e5, "1h": 36e5, "1d": 864e5 } as const;

/** The finest timeframe whose candles still cover the trade, for its price path. */
async function tradePathFor(focus: TradeFocus, now: number) {
  const t = focus.trade;
  for (const tf of ["5m", "15m", "1h", "1d"] as const) {
    const data = await hub().getCandles(t.symbol, tf);
    const first = data.candles[0];
    if (!first || first.time * 1000 > t.openedAt) continue;
    const path = tradePath(t, data.candles, tf, TF_MS[tf], now);
    if (path) return path;
  }
  return null;
}

interface Call {
  id: string;
  name: string;
  args: Record<string, unknown>;
}
interface Step {
  text: string;
  calls: Call[];
}
/** One provider's conversation: it adds the model's turn and the tool results in its own format. */
interface Session {
  model: string;
  /** One model turn. With `onText`, the reply's words are passed on as the model writes them. */
  step(final: boolean, onText?: (text: string) => void): Promise<Step>;
  answer(results: { call: Call; content: string }[]): void;
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw !== "string" || !raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const FINAL_NOTE = "Answer the trader now in words, using what you have; no more tools.";

async function claudeSession(system: string, history: AgentMessage[], toolDefs: ToolDef[]): Promise<Session> {
  const cfg = env();
  const client = new Anthropic({ apiKey: cfg.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 120_000 });
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((m) => ({ role: m.role, content: m.content }));
  const tools: Anthropic.Beta.BetaTool[] = toolDefs.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
  let model = cfg.ANTHROPIC_MODEL;
  return {
    get model() {
      return model;
    },
    async step(final, onText) {
      try {
        const stream = client.beta.messages.stream({
          model: cfg.ANTHROPIC_MODEL,
          max_tokens: 4000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system,
          tools,
          tool_choice: final ? { type: "none" } : { type: "auto" },
          output_config: { effort: "low" },
          messages,
        });
        if (onText) stream.on("text", (delta) => onText(delta));
        const res = await stream.finalMessage();
        if (res.stop_reason === "refusal") throw new ProviderError("Claude declined to answer");
        model = res.model;
        // Echo the whole turn back unchanged, thinking blocks included.
        messages.push({ role: "assistant", content: res.content });
        const text = res.content
          .filter((c): c is Anthropic.Beta.BetaTextBlock => c.type === "text")
          .map((c) => c.text)
          .join("\n");
        const calls = res.content
          .filter((c): c is Anthropic.Beta.BetaToolUseBlock => c.type === "tool_use")
          .map((c) => ({ id: c.id, name: c.name, args: parseArgs(c.input) }));
        return { text, calls };
      } catch (e) {
        if (e instanceof ProviderError) throw e;
        if (e instanceof Anthropic.AuthenticationError) throw new ProviderError("Anthropic refused the API key");
        if (e instanceof Anthropic.RateLimitError) throw new ProviderError("Anthropic rate limit reached");
        if (e instanceof Anthropic.APIError) throw new ProviderError(`Anthropic error ${e.status ?? ""}`.trim());
        throw new ProviderError("Couldn't reach Anthropic");
      }
    },
    answer(results) {
      messages.push({
        role: "user",
        content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.call.id, content: r.content })),
      });
    },
  };
}

interface OpenAiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

async function groqSession(system: string, history: AgentMessage[], toolDefs: ToolDef[]): Promise<Session> {
  const candidates = await groqCandidates();
  const messages: OpenAiMessage[] = [{ role: "system", content: system }, ...history];
  const tools = toolDefs.map((t) => ({ type: "function", function: t }));
  let model = candidates[0];
  let chosen = false;
  return {
    get model() {
      return model;
    },
    async step(final, onText) {
      let last = "Groq failed";
      // Pick the first model that answers, then keep it for the rest of this reply.
      for (const m of chosen ? [model] : candidates) {
        const res = await groqFetch("/chat/completions", {
          method: "POST",
          body: JSON.stringify({
            model: m,
            messages: final ? [...messages, { role: "system", content: FINAL_NOTE }] : messages,
            tools,
            tool_choice: final ? "none" : "auto",
            temperature: 0.3,
            max_completion_tokens: 2000,
            ...(onText ? { stream: true } : {}),
          }),
        });
        if (res.status === 401 || res.status === 403) throw new ProviderError("Groq refused the API key");
        if (!res.ok) {
          last = res.status === 429 ? "Groq free-tier limit reached" : `Groq ${m} failed (${res.status})`;
          if (chosen) break;
          continue;
        }
        const msg = isEventStream(res)
          ? await readOpenAiStream(res, onText)
          : ((await res.json().catch(() => null)) as { choices?: { message?: OpenAiMessage }[] } | null)?.choices?.[0]
              ?.message;
        if (!msg) {
          last = `Groq ${m} returned nothing`;
          continue;
        }
        model = m;
        chosen = true;
        messages.push({
          role: "assistant",
          content: msg.content ?? "",
          tool_calls: msg.tool_calls?.length ? msg.tool_calls : undefined,
        });
        return {
          text: msg.content ?? "",
          calls: (msg.tool_calls ?? []).map((c) => ({
            id: c.id,
            name: c.function.name,
            args: parseArgs(c.function.arguments),
          })),
        };
      }
      throw new ProviderError(last);
    },
    answer(results) {
      for (const r of results) messages.push({ role: "tool", tool_call_id: r.call.id, content: r.content });
    },
  };
}

interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  thoughtSignature?: string;
  thought?: boolean;
}

async function geminiSession(system: string, history: AgentMessage[], toolDefs: ToolDef[]): Promise<Session> {
  const candidates = await geminiCandidates();
  const contents: { role: "user" | "model"; parts: GeminiPart[] }[] = history.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const declarations = toolDefs.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
  let model = candidates[0];
  let chosen = false;
  return {
    get model() {
      return model;
    },
    async step(final, onText) {
      let last = "Gemini failed";
      for (const m of chosen ? [model] : candidates) {
        const res = await geminiFetch(
          `/v1beta/models/${encodeURIComponent(m)}:${onText ? "streamGenerateContent?alt=sse" : "generateContent"}`,
          {
            method: "POST",
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: final ? `${system}\n\n${FINAL_NOTE}` : system }] },
              contents,
              tools: [{ functionDeclarations: declarations }],
              toolConfig: { functionCallingConfig: { mode: final ? "NONE" : "AUTO" } },
              generationConfig: { temperature: 0.3 },
            }),
          },
        );
        if (res.status === 401 || res.status === 403) throw new ProviderError("Google refused the Gemini API key");
        if (!res.ok) {
          last = res.status === 429 ? "Gemini free-tier quota reached" : `Gemini ${m} failed (${res.status})`;
          if (chosen) break;
          continue;
        }
        const parts = isEventStream(res)
          ? await readGeminiStream(res, onText)
          : ((
              (await res.json().catch(() => null)) as {
                candidates?: { content?: { parts?: GeminiPart[] } }[];
              } | null
            )?.candidates?.[0]?.content?.parts ?? []);
        if (!parts.length) {
          last = `Gemini ${m} returned nothing`;
          continue;
        }
        model = m;
        chosen = true;
        // Keep every part as sent, thought signatures included: Gemini needs them back.
        contents.push({ role: "model", parts });
        return {
          text: parts
            .filter((p) => p.text && !p.thought)
            .map((p) => p.text)
            .join(""),
          calls: parts
            .filter((p) => p.functionCall)
            .map((p, i) => ({
              id: `${p.functionCall!.name}:${i}`,
              name: p.functionCall!.name,
              args: p.functionCall!.args ?? {},
            })),
        };
      }
      throw new ProviderError(last);
    },
    answer(results) {
      contents.push({
        role: "user",
        parts: results.map((r) => ({
          functionResponse: { name: r.call.name, response: { result: JSON.parse(r.content) as unknown } },
        })),
      });
    },
  };
}

const isEventStream = (res: Response) => Boolean(res.headers.get("content-type")?.includes("text/event-stream"));

/** Reads a server-sent events body, handing each `data:` line's JSON to `on`. Ends at `[DONE]` or the end. */
async function readSse(res: Response, on: (data: unknown) => void) {
  if (!res.body) return;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    buf += dec.decode(value, { stream: !done });
    const lines = buf.split(/\r?\n/);
    buf = done ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        on(JSON.parse(data));
      } catch {
        // A line that isn't JSON is skipped; the rest of the answer still counts.
      }
    }
    if (done) return;
  }
}

/** An OpenAI-style streamed answer (Groq), put back together: text passed on as it comes, tool calls whole. */
async function readOpenAiStream(res: Response, onText?: (t: string) => void): Promise<OpenAiMessage | undefined> {
  let content = "";
  let any = false;
  const calls: { id: string; type: "function"; function: { name: string; arguments: string } }[] = [];
  await readSse(res, (d) => {
    const delta = (
      d as {
        choices?: {
          delta?: {
            content?: string | null;
            tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
          };
        }[];
      }
    ).choices?.[0]?.delta;
    if (!delta) return;
    any = true;
    if (delta.content) {
      content += delta.content;
      onText?.(delta.content);
    }
    for (const c of delta.tool_calls ?? []) {
      const i = c.index ?? calls.length;
      calls[i] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
      if (c.id) calls[i].id = c.id;
      if (c.function?.name) calls[i].function.name += c.function.name;
      if (c.function?.arguments) calls[i].function.arguments += c.function.arguments;
    }
  });
  if (!any) return undefined;
  const tool_calls = calls.filter(Boolean);
  return { role: "assistant", content, ...(tool_calls.length ? { tool_calls } : {}) };
}

/** Gemini's streamed answer: every part as sent (thought signatures included), text passed on as it comes. */
async function readGeminiStream(res: Response, onText?: (t: string) => void): Promise<GeminiPart[]> {
  const parts: GeminiPart[] = [];
  await readSse(res, (d) => {
    for (const p of (d as { candidates?: { content?: { parts?: GeminiPart[] } }[] }).candidates?.[0]?.content?.parts ??
      []) {
      parts.push(p);
      if (p.text && !p.thought) onText?.(p.text);
    }
  });
  return parts;
}

const SESSIONS: Record<AiProvider, (system: string, history: AgentMessage[], tools: ToolDef[]) => Promise<Session>> = {
  claude: claudeSession,
  gemini: geminiSession,
  groq: groqSession,
};

/** Keeps tool output small enough for free-tier context windows. */
const clip = (v: unknown) => {
  const s = JSON.stringify(v ?? null);
  return s.length > 12_000 ? JSON.stringify({ truncated: true, partial: s.slice(0, 12_000) }) : s;
};

async function converse(
  session: Session,
  ctx: AgentContext,
  now: number,
  extra: { focus?: TradeFocus; ops?: OpsContext; onEvent?: (e: AgentStreamEvent) => void } = {},
) {
  const t: ToolContext = { ctx, proposals: [], now, focus: extra.focus, ops: extra.ops };
  const used: string[] = [];
  let text = "";
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let streamed = false;
    const onText = extra.onEvent
      ? (t: string) => {
          streamed = true;
          extra.onEvent!({ type: "text", text: t });
        }
      : undefined;
    const step = await session.step(round === MAX_ROUNDS - 1, onText);
    text = step.text.trim();
    if (!step.calls.length) break;
    // Words written before a tool call aren't the answer: the browser clears them.
    if (streamed) extra.onEvent?.({ type: "reset" });
    const results = await Promise.all(
      step.calls.slice(0, 6).map(async (call) => {
        used.push(call.name);
        extra.onEvent?.({ type: "tool", tool: call.name });
        const out = await runTool(call.name, call.args, t).catch((e: unknown) => {
          log.warn("tool failed", { tool: call.name, error: redact(e instanceof Error ? e.message : String(e)) });
          return { error: "That tool failed" };
        });
        return { call, content: clip(out) };
      }),
    );
    // A provider must get an answer for every call it made, even ones past the cap.
    for (const call of step.calls.slice(6)) results.push({ call, content: clip({ error: "Too many calls at once" }) });
    session.answer(results);
  }
  return { text, proposals: t.proposals, tools: used };
}

/** Answers the owner with the first provider that works; a failure part-way restarts with the next. */
export async function askAgent(
  messages: AgentMessage[],
  ctx: AgentContext,
  now = Date.now(),
  opts: {
    focus?: TradeFocus;
    provider?: AgentProvider;
    scope?: "system";
    ops?: OpsContext;
    /** Progress as it happens, for a streamed reply. */
    onEvent?: (e: AgentStreamEvent) => void;
  } = {},
): Promise<AgentReply | { error: string; status: number }> {
  const available = aiProviders();
  if (!available.length) return { error: "No AI provider key is set on the server", status: 503 };
  // The preferred provider goes first; the rest keep their usual order.
  const providers =
    opts.provider && available.includes(opts.provider)
      ? [opts.provider, ...available.filter((p) => p !== opts.provider)]
      : available;
  const base = SYSTEM.replace("{{now}}", ist(now));
  const ops = opts.scope === "system";
  const system = opts.focus ? `${base}\n\n${TRADE_SYSTEM}` : ops ? `${base}\n\n${OPS_SYSTEM}` : base;
  const toolDefs = opts.focus ? [...TRADE_TOOLS, ...TOOLS] : ops ? [...OPS_TOOLS, ...TOOLS] : TOOLS;
  const errors: string[] = [];
  const failed: { provider: AgentProvider; error: string }[] = [];
  for (const provider of providers) {
    try {
      opts.onEvent?.({ type: "provider", provider });
      const session = await SESSIONS[provider](system, messages, toolDefs);
      const out = await converse(session, ctx, now, {
        focus: opts.focus,
        ops: ops ? opts.ops : undefined,
        onEvent: opts.onEvent,
      });
      if (!out.text && !out.proposals.length) throw new ProviderError(`${provider} gave an empty answer`);
      log.info("agent answered", {
        provider,
        model: session.model,
        tools: out.tools.length,
        proposals: out.proposals.length,
      });
      // Doesn't wait for Telegram: a resolved incident is sent in the background.
      providerWorked(provider);
      return {
        reply: out.text || "I've put the suggestion below for you to confirm or dismiss.",
        proposals: out.proposals,
        tools: out.tools,
        provider,
        model: session.model,
        ...(failed.length ? { fallbackFrom: failed } : {}),
      };
    } catch (e) {
      // Anything this provider streamed is dropped; the next one starts afresh.
      opts.onEvent?.({ type: "reset" });
      const why = e instanceof ProviderError ? e.message : "The agent failed";
      errors.push(why);
      failed.push({ provider, error: why.slice(0, 160) });
      providerFailed(provider, why);
      log.warn("agent provider failed", { provider, error: redact(e instanceof Error ? e.message : String(e)) });
    }
  }
  void notify({
    category: "agent",
    severity: "warning",
    title: "AI agent failure",
    fields: [
      ["Agent", opts.focus ? "Trade conversation" : ops ? "System conversation" : "AI agent"],
      ["Providers tried", providers.join(", ")],
      ["Event", "Every provider failed for one question"],
      ["Reason", errors.join(" · ").slice(0, 280)],
    ],
    action: "Check the providers' keys, quotas and status pages.",
    time: now,
    key: "agent:all-failed",
  });
  return { error: errors.join(" · "), status: 502 };
}

/** Failures per provider in a sliding window, to tell a blip from a sustained outage. */
const failures = new Map<AgentProvider, number[]>();
const WINDOW_MS = 10 * 60_000;
const SUSTAINED = 3;

function providerFailed(provider: AgentProvider, why: string) {
  const now = Date.now();
  const list = (failures.get(provider) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  failures.set(provider, list);
  if (list.length < SUSTAINED) return;
  openIncident(`ai:${provider}`, {
    category: "agent",
    severity: "warning",
    title: "AI provider failing",
    fields: [
      ["Provider", provider],
      ["Event", `${list.length} failures in the last 10 minutes`],
      ["Status", "Unavailable; other providers answer instead where set up"],
      ["Reason", why.slice(0, 200)],
    ],
    action: "Check the provider's key, quota and status page.",
    time: list[0],
  });
}

function providerWorked(provider: AgentProvider) {
  failures.delete(provider);
  resolveIncident(`ai:${provider}`, `${provider} is answering again`);
}
