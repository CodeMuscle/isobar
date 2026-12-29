import type { ClosedTrade, Desk, Position } from "./desk";
import { runStrategies } from "./strategies";
import { ENTRY_TF, TF_SEC } from "./strategies/gold-setups";
import type { DailyTrend } from "./strategies/indicators";
import type { Setup } from "./strategies/types";
import { IST_OFFSET_MS, istDayStart } from "./time";
import type { Candle } from "./types";

/**
 * The strategy runner: every strategy trades gold on its own, with its own daily rule.
 * - At most three trades a day, one at a time.
 * - Two wins in a row: done for the day (no third trade).
 * - Three losses: done for the day.
 */
export const RUNNER_MAX_TRADES = 3;
export const RUNNER_ORIGIN = "strategy" as const;
const DAY = 864e5;

export type Outcome = "win" | "loss";
export type DayStatus = "ready" | "in-trade" | "done-wins" | "done-losses" | "done-max";

export interface StrategyDay {
  strategy: string;
  /** Trades opened today, open and closed. */
  taken: number;
  open: boolean;
  /** Today's closed results, in the order they closed. */
  results: Outcome[];
  pnl: number;
  status: DayStatus;
  detail: string;
}

export const isRunnerTrade = (t: Pick<Position, "origin">) => t.origin === RUNNER_ORIGIN;
const outcome = (t: ClosedTrade): Outcome => (t.pnl > 0 ? "win" : "loss");

const LOSS_WORDS = ["", "One loss", "Two losses", "Three losses", "Four losses", "Five losses"];

/**
 * Where one strategy stands today. `lossLimit` is three for the scanner's strategies and the desk plans'
 * own setting (two by default) for theirs.
 */
export function strategyDay(desk: Desk, strategy: string, now: number, lossLimit = RUNNER_MAX_TRADES): StrategyDay {
  const start = istDayStart(now);
  const mine = (t: Position) => isRunnerTrade(t) && t.strategy === strategy && t.openedAt >= start;
  const open = desk.open.filter(mine);
  const closed = desk.closed.filter(mine).sort((a, b) => a.closedAt - b.closedAt);
  const results = closed.map(outcome);
  const taken = open.length + closed.length;
  const pnl = closed.reduce((a, c) => a + c.pnl, 0);
  const losses = results.filter((r) => r === "loss").length;
  const twoWins = results.length >= 2 && results.at(-1) === "win" && results.at(-2) === "win";
  let status: DayStatus;
  let detail: string;
  if (open.length) {
    status = "in-trade";
    detail = `In a trade (${taken} of ${RUNNER_MAX_TRADES} today)`;
  } else if (twoWins) {
    status = "done-wins";
    detail = "Two wins in a row: done for today";
  } else if (losses >= lossLimit) {
    status = "done-losses";
    detail = `${LOSS_WORDS[lossLimit] ?? `${lossLimit} losses`}: done for today`;
  } else if (taken >= RUNNER_MAX_TRADES) {
    status = "done-max";
    detail = "Three trades taken: done for today";
  } else {
    status = "ready";
    detail = taken ? `Waiting for a setup (${taken} of ${RUNNER_MAX_TRADES} taken)` : "Waiting for a setup";
  }
  return { strategy, taken, open: open.length > 0, results, pnl, status, detail };
}

// ---------- reports ----------

export interface Bucket {
  /** Start of the day, week (Monday) or month, epoch ms at IST midnight. */
  start: number;
  pnl: number;
  trades: number;
  wins: number;
}

/** The IST calendar date of a moment, as UTC fields of a shifted Date. */
const istDate = (ms: number) => new Date(ms + IST_OFFSET_MS);
/** Epoch ms of IST midnight on a calendar date. */
export const istMidnight = (y: number, m: number, d: number) => Date.UTC(y, m, d) - IST_OFFSET_MS;
/** The day the strategy runner went live: 17 December 2026, 00:00 IST. */
export const RUNNER_LAUNCH = istMidnight(2026, 11, 17);

export const dayKey = (ms: number) => istDayStart(ms);
export function weekKey(ms: number) {
  const d = istDate(ms);
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  return istMidnight(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back);
}
export function monthKey(ms: number) {
  const d = istDate(ms);
  return istMidnight(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/** Totals by day, week or month of closing (IST). */
export function bucketize(trades: ClosedTrade[], keyOf: (ms: number) => number): Map<number, Bucket> {
  const m = new Map<number, Bucket>();
  for (const t of trades) {
    const k = keyOf(t.closedAt);
    const b = m.get(k) ?? { start: k, pnl: 0, trades: 0, wins: 0 };
    b.pnl += t.pnl;
    b.trades++;
    if (t.pnl > 0) b.wins++;
    m.set(k, b);
  }
  return m;
}

/** The weeks (Monday first) that a month's calendar shows, each as seven day starts. */
export function monthGrid(month: number): number[][] {
  const d = istDate(month);
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth();
  const first = weekKey(istMidnight(y, mo, 1));
  const last = istMidnight(y, mo + 1, 0);
  const weeks: number[][] = [];
  for (let w = first; w <= last; w += 7 * DAY) weeks.push(Array.from({ length: 7 }, (_, i) => w + i * DAY));
  return weeks;
}

export const sameMonth = (a: number, b: number) => monthKey(a) === monthKey(b);
export const addMonths = (month: number, n: number) => {
  const d = istDate(month);
  return istMidnight(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
};

// ---------- strategy verdicts ----------

export type Verdict = "best" | "keep" | "improving" | "watch" | "remove" | "early" | "none";
export type Trend = "improving" | "worsening" | "steady" | null;

export interface StrategyStats {
  strategy: string;
  trades: number;
  wins: number;
  winRate: number;
  net: number;
  /** Average result per trade. */
  expectancy: number;
  profitFactor: number | null;
  /** Largest fall from a high in this strategy's running total. */
  maxDrawdown: number;
  /** Later half of its trades against the earlier half. */
  trend: Trend;
  /** Average per trade over its last ten trades. */
  recent: number | null;
  verdict: Verdict;
  why: string;
}

/** Below this, a strategy's numbers are too thin to judge. */
export const MIN_TRADES = 10;
/** Before calling a strategy one to remove. */
export const REMOVE_TRADES = 20;

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function trendOf(pnls: number[]): Trend {
  if (pnls.length < MIN_TRADES) return null;
  const half = Math.floor(pnls.length / 2);
  const early = avg(pnls.slice(0, half));
  const late = avg(pnls.slice(half));
  const scale = avg(pnls.map(Math.abs)) || 1;
  const delta = (late - early) / scale;
  return delta > 0.15 ? "improving" : delta < -0.15 ? "worsening" : "steady";
}

/** Per-strategy results and a plain verdict, best first. Names with no trades are listed as "none". */
export function strategyStats(trades: ClosedTrade[], names: readonly string[]): StrategyStats[] {
  const by = new Map<string, ClosedTrade[]>();
  for (const n of names) by.set(n, []);
  for (const t of trades) {
    const n = t.strategy || "Unnamed";
    by.set(n, [...(by.get(n) ?? []), t]);
  }
  const rows: StrategyStats[] = [...by.entries()].map(([strategy, list]) => {
    const sorted = [...list].sort((a, b) => a.closedAt - b.closedAt);
    const pnls = sorted.map((t) => t.pnl);
    const wins = pnls.filter((p) => p > 0);
    const gw = wins.reduce((a, b) => a + b, 0);
    const gl = -pnls.filter((p) => p <= 0).reduce((a, b) => a + b, 0);
    let run = 0;
    let peak = 0;
    let dd = 0;
    for (const p of pnls) {
      run += p;
      peak = Math.max(peak, run);
      dd = Math.max(dd, peak - run);
    }
    const net = gw - gl;
    const n = pnls.length;
    const pf = gl > 0 ? gw / gl : null;
    const trend = trendOf(pnls);
    let verdict: Verdict;
    let why: string;
    if (!n) {
      verdict = "none";
      why = "No trades yet";
    } else if (n < MIN_TRADES) {
      verdict = "early";
      why = `${n} of ${MIN_TRADES} trades needed to judge`;
    } else if (n >= REMOVE_TRADES && net < 0 && (pf ?? 0) < 0.9 && trend !== "improving") {
      verdict = "remove";
      why = "Losing over 20+ trades and not getting better";
    } else if (net > 0 && (pf === null || pf >= 1.2)) {
      verdict = "keep";
      why = "Making money with a healthy profit factor";
    } else if (trend === "improving") {
      verdict = "improving";
      why = "Its recent trades are clearly better than its early ones";
    } else {
      verdict = "watch";
      why = net > 0 ? "Profitable, but only just" : "Losing, but not enough trades yet to drop it";
    }
    return {
      strategy,
      trades: n,
      wins: wins.length,
      winRate: n ? (wins.length / n) * 100 : 0,
      net,
      expectancy: n ? net / n : 0,
      profitFactor: pf,
      maxDrawdown: dd,
      trend,
      recent: n >= 5 ? avg(pnls.slice(-10)) : null,
      verdict,
      why,
    };
  });
  // The best: the highest average per trade among those with enough trades and a profit.
  const best = rows
    .filter((r) => r.trades >= MIN_TRADES && r.net > 0 && r.verdict === "keep")
    .sort((a, b) => b.expectancy - a.expectancy)[0];
  if (best) {
    best.verdict = "best";
    best.why = "Highest average result per trade";
  }
  const order: Verdict[] = ["best", "keep", "improving", "watch", "remove", "early", "none"];
  return rows.sort(
    (a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict) || b.expectancy - a.expectancy || b.trades - a.trades,
  );
}

/**
 * The day a device that has never run the runner starts from: today, but never before the launch day,
 * so opening the app starts trading at once instead of the next morning.
 */
export function firstStartDay(now: number) {
  return Math.max(RUNNER_LAUNCH, istDayStart(now));
}

/**
 * True while the live price sits between a setup's stop and target. A setup with no fixed target (the daily
 * breakout swing trails instead) only needs the price on the right side of its stop.
 */
export function stillValid(
  x: { direction: string; stop: number | null; target: number | null; spec?: unknown },
  price: number | null,
) {
  if (price === null || x.stop === null) return false;
  if (x.target === null) return x.spec !== undefined && (x.direction === "long" ? price > x.stop : price < x.stop);
  return x.direction === "long" ? price > x.stop && price < x.target : price < x.stop && price > x.target;
}

export type RunnerTf = "5m" | "15m" | "1h";

/**
 * The setups the runner may trade. A gold setup whose entry needs finer bars than the runner's
 * timeframe (Liquidity Sweep + MSS and the previous-day reversal enter on 5M) is read from
 * those finer bars instead: on coarser bars its entry can never be confirmed.
 */
export function runnerSetups(
  candles: Candle[],
  tf: RunnerTf,
  entryBars: Partial<Record<RunnerTf, Candle[]>>,
  prevDay: { high: number; low: number } | null,
  /** Gold's daily trend, for London breakout (see dailyTrend); unknown, it isn't traded. */
  dailyTrend: DailyTrend | null = null,
): (Setup & { tf: RunnerTf })[] {
  const finer = (strategy: string) => {
    const e = ENTRY_TF[strategy];
    return e !== undefined && TF_SEC[e] < TF_SEC[tf];
  };
  const out = runStrategies({ candles, tf, decimals: 2, prevDay, dailyTrend })
    .setups.filter((s) => !finer(s.strategy))
    .map((s) => ({ ...s, tf }));
  for (const etf of new Set(Object.values(ENTRY_TF))) {
    if (TF_SEC[etf] >= TF_SEC[tf]) continue;
    const bars = entryBars[etf];
    if (!bars || bars.length < 60) continue;
    for (const s of runStrategies({ candles: bars, tf: etf, decimals: 2, prevDay, dailyTrend }).setups)
      if (ENTRY_TF[s.strategy] === etf) out.push({ ...s, tf: etf });
  }
  return out;
}
