import { sessionsAt } from "./account";
import type { ClosedTrade } from "./desk";
import type { Params } from "./rulebook";
import { planBacktest } from "./plan-backtest";
import { runStrategies } from "./strategies";
import { DEFAULT_PLAN_RULES, isPlanName, type PlanRules } from "./strategies/desk-plans";
import { GOLD_SETUPS, goldSetups, TF_SEC } from "./strategies/gold-setups";
import { atr, type DailyTrend, dailyTrendLookup, ema, rsi } from "./strategies/indicators";
import type { CalendarEvent, Candle, Timeframe } from "./types";

export interface Costs {
  balance: number;
  /** Overrides the strategy's own risk when set. */
  riskPct: number | null;
  /** A fixed size for every trade (the paper account's 0.5 lot); null sizes each trade by risk. */
  lots?: number | null;
  /** Dollars per ounce, paid once on entry. */
  spread: number;
  /** Dollars per lot, round trip. */
  commission: number;
  /** Dollars per ounce, on each fill. */
  slippage: number;
}

export type Condition = "Trending up" | "Trending down" | "Ranging";

export interface BtTrade {
  side: 1 | -1;
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  stop: number;
  /** Null for a desk plan with no fixed target (the daily breakout swing trails instead). */
  target: number | null;
  lots: number;
  pnl: number;
  /** Spread, slippage on both fills and commission, in dollars (already in pnl). */
  cost?: number;
  reason: "stop" | "target" | "cross" | "time" | "end";
  condition: Condition;
}

export interface BtResult {
  trades: BtTrade[];
  equity: { time: number; equity: number }[];
  bars: number;
  /** Signals skipped by a filter, by reason. */
  skipped: Record<string, number>;
  /** The bars the trades' indices point into, when a desk plan folded the given ones to its own timeframe. */
  candles?: Candle[];
}

const OZ_PER_LOT = 100;
const WARMUP = 60;

/** Bar index's IST calendar day, for the daily trade cap. */
const istDay = (sec: number) => Math.floor((sec + 19_800) / 86_400);

/**
 * Walks the candles one bar at a time. A signal on a closed bar fills at the next bar's open,
 * one position at a time; if a bar touches both stop and target, the stop counts first.
 * `onProgress` lets a caller yield to the UI between chunks.
 */
export async function backtest(
  c: Candle[],
  p: Params,
  costs: Costs,
  opts: {
    tf: Timeframe;
    events?: CalendarEvent[];
    onProgress?: (done: number) => Promise<void> | void;
    /** The desk plans' rules as set on the Strategy report (risk comes from the strategy's own setting). */
    plan?: Partial<PlanRules>;
  } = { tf: "1h" },
): Promise<BtResult> {
  // A desk plan trades on its own timeframe with its own exits and risk sizing.
  if (p.entry === "scanner" && isPlanName(p.scanner))
    return planBacktest(c, p.scanner, { ...DEFAULT_PLAN_RULES, ...opts.plan, riskPct: p.riskPct }, costs, opts);
  const closes = c.map((k) => k.close);
  const emaF = ema(closes, p.fast);
  const emaS = ema(closes, p.slow);
  const r = rsi(closes, 14);
  const a = atr(c, 14);
  const risk = costs.riskPct ?? p.riskPct;
  const highImpact = (opts.events ?? []).filter((e) => e.impact === "high" && e.currency === "USD").map((e) => e.time);

  const trades: BtTrade[] = [];
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);
  let equity = costs.balance;
  const curve = [{ time: c[0]?.time ?? 0, equity }];
  const perDay = new Map<number, number>();
  let busyUntil = -1;
  const seen = new Set<string>();
  // The scanner's London breakout trades only with the daily trend, read from these same bars.
  const trendAt = p.entry === "scanner" ? dailyTrendLookup(c) : undefined;

  for (let i = Math.max(WARMUP, p.slow + 2); i < c.length - 1; i++) {
    if (opts.onProgress && i % 40 === 0) await opts.onProgress(i / c.length);
    if (i <= busyUntil) continue;

    const sig = signal(c, i, p, emaF, emaS, r, opts.tf, seen, trendAt);
    if (!sig) continue;
    const { side } = sig;
    if (p.direction === "long" && side < 0) continue;
    if (p.direction === "short" && side > 0) continue;
    if (p.useTrend && (side > 0 ? !(emaF[i] > emaS[i]) : !(emaF[i] < emaS[i]))) {
      skip("Trend filter");
      continue;
    }
    if (p.useRsi && (side > 0 ? !(r[i] > p.rsiLevel) : !(r[i] < 100 - p.rsiLevel))) {
      skip("RSI confirmation");
      continue;
    }
    const next = c[i + 1];
    const at = next.time * 1000;
    const ses = sessionsAt(at);
    const allowed = ses.some((s) => (s === "overlap" ? p.sessions.london || p.sessions.newyork : p.sessions[s]));
    if (!allowed) {
      skip("Session filter");
      continue;
    }
    if (p.newsFilter && highImpact.some((t) => Math.abs(t - at) <= p.newsWindow * 60_000)) {
      skip("News filter");
      continue;
    }
    const day = istDay(next.time);
    if ((perDay.get(day) ?? 0) >= p.maxPerDay) {
      skip("Daily trade cap");
      continue;
    }

    const entry = next.open + side * (costs.spread + costs.slippage);
    let stop: number;
    if (sig.stop !== null && p.stopType === "structure") stop = sig.stop - side * p.stopBuffer;
    else if (p.stopType === "structure") {
      const win = c.slice(Math.max(0, i - p.structureLookback + 1), i + 1);
      stop =
        side > 0
          ? Math.min(...win.map((k) => k.low)) - p.stopBuffer
          : Math.max(...win.map((k) => k.high)) + p.stopBuffer;
    } else stop = entry - side * (Number.isFinite(a[i]) ? a[i] : next.high - next.low) * p.atrMult;
    const dist = (entry - stop) * side;
    if (!(dist > 0)) {
      skip("Stop on the wrong side");
      continue;
    }
    const target = entry + side * dist * p.targetRR;
    const lots = costs.lots ? costs.lots : Math.floor(((equity * risk) / 100 / (dist * OZ_PER_LOT)) * 100) / 100;
    if (lots < 0.01) {
      skip("Below the 0.01 minimum lot");
      continue;
    }

    // Walk forward from the entry bar.
    let exit = c[c.length - 1].close;
    let exitIndex = c.length - 1;
    let reason: BtTrade["reason"] = "end";
    for (let j = i + 1; j < c.length; j++) {
      const k = c[j];
      const hitStop = side > 0 ? k.low <= stop : k.high >= stop;
      const hitTarget = side > 0 ? k.high >= target : k.low <= target;
      if (hitStop) {
        exit = (side > 0 ? Math.min(stop, k.open) : Math.max(stop, k.open)) - side * costs.slippage;
        reason = "stop";
        exitIndex = j;
        break;
      }
      if (hitTarget) {
        exit = target - side * costs.slippage;
        reason = "target";
        exitIndex = j;
        break;
      }
      if (p.exitOnCross && j > i + 1 && (side > 0 ? emaF[j] < emaS[j] : emaF[j] > emaS[j])) {
        exit = k.close - side * costs.slippage;
        reason = "cross";
        exitIndex = j;
        break;
      }
      if (p.timeExit > 0 && j - (i + 1) + 1 >= p.timeExit) {
        exit = k.close - side * costs.slippage;
        reason = "time";
        exitIndex = j;
        break;
      }
    }
    const pnl = (exit - entry) * side * lots * OZ_PER_LOT - costs.commission * lots;
    equity += pnl;
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    busyUntil = exitIndex;
    const slope = Number.isFinite(a[i]) && a[i] > 0 && i >= 10 ? (emaS[i] - emaS[i - 10]) / a[i] : 0;
    trades.push({
      side,
      entryIndex: i + 1,
      exitIndex,
      entryTime: next.time * 1000,
      exitTime: c[exitIndex].time * 1000,
      entry,
      exit,
      stop,
      target,
      lots,
      pnl,
      cost: (costs.spread + 2 * costs.slippage) * lots * OZ_PER_LOT + costs.commission * lots,
      reason,
      condition: slope > 1 ? "Trending up" : slope < -1 ? "Trending down" : "Ranging",
    });
    curve.push({ time: c[exitIndex].time, equity });
  }
  return { trades, equity: curve, bars: c.length, skipped };
}

/** The entry signal on closed bar i, if any. */
function signal(
  c: Candle[],
  i: number,
  p: Params,
  emaF: number[],
  emaS: number[],
  r: number[],
  tf: Timeframe,
  seen?: Set<string>,
  trendAt?: (sec: number) => DailyTrend | null,
): { side: 1 | -1; stop: number | null } | null {
  const k = c[i];
  switch (p.entry) {
    case "pullback":
      if (k.low <= emaF[i] && k.close > emaF[i] && emaF[i] > emaS[i]) return { side: 1, stop: null };
      if (k.high >= emaF[i] && k.close < emaF[i] && emaF[i] < emaS[i]) return { side: -1, stop: null };
      return null;
    case "breakout": {
      const win = c.slice(i - p.breakoutLookback, i);
      if (win.length < p.breakoutLookback) return null;
      if (k.close > Math.max(...win.map((x) => x.high))) return { side: 1, stop: null };
      if (k.close < Math.min(...win.map((x) => x.low))) return { side: -1, stop: null };
      return null;
    }
    case "cross":
      if (emaF[i - 1] <= emaS[i - 1] && emaF[i] > emaS[i]) return { side: 1, stop: null };
      if (emaF[i - 1] >= emaS[i - 1] && emaF[i] < emaS[i]) return { side: -1, stop: null };
      return null;
    case "rsi":
      if (r[i - 1] < 30 && r[i] >= 30) return { side: 1, stop: null };
      if (r[i - 1] > 70 && r[i] <= 70) return { side: -1, stop: null };
      return null;
    case "scanner": {
      // The gold setups read the previous New York day's high and low from the bars themselves, so
      // they get about two days of bars; the wider scanner keeps its usual 300.
      const gold = Object.values(GOLD_SETUPS).some((g) => g.name === p.scanner);
      if (gold) {
        const span = Math.max(300, Math.ceil((52 * 3600) / TF_SEC[tf]));
        const g = goldSetups(c.slice(Math.max(0, i - span + 1), i + 1), tf).find(
          (x) => GOLD_SETUPS[x.key].name === p.scanner && x.status === "active" && x.time === k.time && x.stop !== null,
        );
        return g ? { side: g.direction === "long" ? 1 : -1, stop: g.stop } : null;
      }
      const res = runStrategies({
        candles: c.slice(Math.max(0, i - 299), i + 1),
        tf,
        decimals: 2,
        dailyTrend: trendAt?.(k.time) ?? null,
      });
      // As the runner does: a setup is traded once, when it is first active within two bars of forming.
      const from = c[Math.max(0, i - 2)].time;
      const s = res.setups.find(
        (x) =>
          x.strategy === p.scanner &&
          x.status === "active" &&
          x.time >= from &&
          x.time <= k.time &&
          !(seen ?? new Set()).has(x.id),
      );
      if (s) seen?.add(s.id);
      return s ? { side: s.direction === "long" ? 1 : -1, stop: s.stop } : null;
    }
  }
}

/** Backtest trades in the shape the account statistics expect. */
export const asClosed = (t: BtTrade[]): ClosedTrade[] =>
  t.map((x, i) => ({
    id: `bt-${i}`,
    symbol: "XAUUSD" as const,
    side: x.side,
    lots: x.lots,
    entry: x.entry,
    stop: x.stop,
    target: x.target,
    openedAt: x.entryTime,
    exit: x.exit,
    pnl: x.pnl,
    closedAt: x.exitTime,
    reason: x.reason === "stop" ? "stop" : x.reason === "target" ? "target" : "manual",
  }));
