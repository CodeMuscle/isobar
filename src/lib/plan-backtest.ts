import type { BtResult, BtTrade, Costs } from "./backtest";
import { fold } from "./candles";
import type { Position } from "./desk";
import { managePlan } from "./plan-manage";
import {
  dailyBreakout,
  DAILY_BREAKOUT,
  londonRange,
  LONDON_RANGE,
  manageFor,
  newsBlackout,
  NR7,
  nr7,
  NY_OPEN_RANGE,
  nyOpenRange,
  type BreakoutVariant,
  type PlanName,
  type PlanRules,
  type PlanSetup,
  riskLots,
  TREND_EMA_BARS,
  trendPullback,
  TURTLE,
  turtle,
} from "./strategies/desk-plans";
import { atr, ema } from "./strategies/indicators";
import { istDayStart } from "./time";
import type { CalendarEvent, Candle } from "./types";

const OZ_PER_LOT = 100;
const FAR = 4_102_444_800; // 2100: every bar counts as closed

/** The bars' spacing in seconds: the most common gap between neighbours. */
export function barSeconds(c: Candle[]): number {
  const counts = new Map<number, number>();
  for (let i = 1; i < Math.min(c.length, 500); i++) {
    const d = c[i].time - c[i - 1].time;
    if (d > 0) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best = 0;
  let n = 0;
  for (const [d, k] of counts) if (k > n) [best, n] = [d, k];
  return best;
}

/** The bars a plan trades on, folded from finer ones, or why these bars can't serve. */
function planBars(c: Candle[], plan: PlanName) {
  const sec = barSeconds(c);
  if (plan === LONDON_RANGE || plan === NY_OPEN_RANGE) {
    if (sec > 900 || !sec) return { error: `The ${plan} needs 15M or 5M bars` };
    return { bars: sec === 900 ? c : fold(c, 900), sec: 900, d1: fold(c, 86_400) };
  }
  if (plan === NR7) {
    if (!sec || sec > 3600) return { error: "The NR7 breakout needs 1H or finer bars" };
    return { bars: sec === 3600 ? c : fold(c, 3600), sec: 3600, d1: [] as Candle[] };
  }
  if (plan === DAILY_BREAKOUT || plan === TURTLE) {
    if (!sec || sec > 86_400) return { error: `The ${plan} needs daily or finer bars` };
    const d1 = sec === 86_400 ? c : fold(c, 86_400);
    return { bars: d1, sec: 86_400, d1 };
  }
  if (!sec || sec > 3600) return { error: "The trend pullback needs 1H or finer bars (4H is built from them)" };
  const h1 = sec === 3600 ? c : fold(c, 3600);
  const h4 = fold(c, 14_400);
  if (h4.length < TREND_EMA_BARS + 50)
    return {
      error: `The trend pullback needs about ${TREND_EMA_BARS + 50} 4H bars for its 200 EMA (some ${Math.ceil(((TREND_EMA_BARS + 50) * 4) / 24 / 5)} weeks of 1H history); these bars make ${h4.length}. Import longer 1H history to test it.`,
    };
  return { bars: h1, sec: 3600, h4, d1: [] as Candle[] };
}

/**
 * Backtests one desk plan the way the runner trades it: a setup on a closed bar fills at the next bar's open,
 * one trade at a time, sized to risk the set share of equity; then half off at 2R, the trailing stop and the
 * New York close exit run bar by bar (a bar touching both the stop and a profit level counts as the stop).
 * Each IST day stops after the set number of losses or three trades; no entries around US CPI, NFP and FOMC.
 */
export async function planBacktest(
  c: Candle[],
  plan: PlanName,
  rules: PlanRules,
  costs: Costs,
  opts: {
    events?: CalendarEvent[];
    onProgress?: (done: number) => Promise<void> | void;
    /** Other settings for the daily breakout plans, for stress tests. */
    variant?: BreakoutVariant;
  } = {},
): Promise<BtResult> {
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);
  let equity = costs.balance;
  const curve = [{ time: c[0]?.time ?? 0, equity }];
  const prep = planBars(c, plan);
  if ("error" in prep) {
    skip(prep.error!);
    return { trades: [], equity: curve, bars: c.length, skipped };
  }
  const bars = prep.bars;
  let setups: PlanSetup[];
  if (plan === LONDON_RANGE) {
    const days = Math.ceil((bars[bars.length - 1].time - bars[0].time) / 86_400) + 1;
    setups = londonRange(bars, prep.d1, FAR, rules, days);
  } else if (plan === DAILY_BREAKOUT) setups = dailyBreakout(bars, FAR, bars.length, opts.variant);
  else if (plan === TURTLE) setups = turtle(bars, FAR, bars.length, opts.variant);
  else if (plan === NY_OPEN_RANGE) setups = nyOpenRange(bars, FAR);
  else if (plan === NR7) setups = nr7(bars, FAR);
  else setups = trendPullback(bars, prep.h4!, FAR, bars.length).setups;
  for (const s of setups) if (s.status === "watch") skip("Asian range too wide");
  setups = setups.filter((s) => s.status === "active").sort((a, b) => a.time - b.time);

  const index = new Map(bars.map((k, i) => [k.time, i]));
  const closes = bars.map((k) => k.close);
  const slow = ema(closes, 50);
  const a = atr(bars, 14);
  const risk = costs.riskPct ?? rules.riskPct;
  const trades: BtTrade[] = [];
  const perDay = new Map<number, { n: number; losses: number }>();
  let busyUntil = -1;

  for (let n = 0; n < setups.length; n++) {
    if (opts.onProgress && n % 25 === 0) await opts.onProgress(n / setups.length);
    const x = setups[n];
    const i = index.get(x.time);
    if (i === undefined || i + 1 >= bars.length) continue;
    if (i < busyUntil) {
      skip("Already in a trade");
      continue;
    }
    const next = bars[i + 1];
    const at = next.time * 1000;
    const day = istDayStart(at);
    const today = perDay.get(day) ?? { n: 0, losses: 0 };
    if (today.losses >= rules.lossesPerDay) {
      skip(`${rules.lossesPerDay} losses that day`);
      continue;
    }
    if (today.n >= 3) {
      skip("Daily trade cap");
      continue;
    }
    if (newsBlackout(opts.events ?? [], at, rules.newsMinutes)) {
      skip("US CPI, NFP or FOMC window");
      continue;
    }
    const side: 1 | -1 = x.direction === "long" ? 1 : -1;
    const entry = next.open + side * (costs.spread + costs.slippage);
    const stop = x.stop!;
    if (!((entry - stop) * side > 0)) {
      skip("Opened past the stop");
      continue;
    }
    const lots = riskLots(equity, risk, entry, stop);
    if (lots < 0.01) {
      skip("Below the 0.01 minimum lot");
      continue;
    }
    const manage = manageFor(x.spec, side, entry, stop, lots);
    let p: Position = {
      id: x.id,
      symbol: "XAUUSD",
      side,
      lots,
      entry,
      stop,
      target: manage.partialAt ?? x.target,
      openedAt: at,
      manage,
    };
    const target = p.target;
    let exit = bars[bars.length - 1].close;
    let exitIndex = bars.length - 1;
    let reason: BtTrade["reason"] = "end";
    for (let j = i + 1; j < bars.length; j++) {
      // The Turtle's stop moves to the 20-day low (high for a short) known before this bar.
      const ch = p.manage?.channel;
      if (ch && j >= ch) {
        const win = bars.slice(j - ch, j);
        const level = side > 0 ? Math.min(...win.map((k) => k.low)) : Math.max(...win.map((k) => k.high));
        if (p.stop === null || (level - p.stop) * side > 0) p = { ...p, stop: level };
      }
      const step = managePlan(p, bars[j], (bars[j].time + prep.sec) * 1000);
      p = step.next;
      if (step.partial)
        p = {
          ...p,
          manage: { ...p.manage!, banked: p.manage!.banked - side * costs.slippage * step.partial.lots * OZ_PER_LOT },
        };
      if (step.exit) {
        exit = step.exit.price - side * costs.slippage;
        reason = step.exit.reason;
        exitIndex = j;
        break;
      }
    }
    const pnl = (exit - p.entry) * side * p.lots * OZ_PER_LOT + p.manage!.banked - costs.commission * lots;
    equity += pnl;
    perDay.set(day, { n: today.n + 1, losses: today.losses + (pnl > 0 ? 0 : 1) });
    busyUntil = exitIndex;
    const slope = Number.isFinite(a[i]) && a[i] > 0 && i >= 10 ? (slow[i] - slow[i - 10]) / a[i] : 0;
    trades.push({
      side,
      entryIndex: i + 1,
      exitIndex,
      entryTime: at,
      exitTime: bars[exitIndex].time * 1000,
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
    curve.push({ time: bars[exitIndex].time, equity });
  }
  return { trades, equity: curve, bars: bars.length, skipped, ...(bars !== c ? { candles: bars } : {}) };
}
