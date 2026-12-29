import type { ClosedTrade } from "./desk";
import { instrumentMeta } from "./instruments";
import type { ReviewReport, ReviewStrategy, Verdict } from "./review";
import { rUnit } from "./trade-view";

/** Short names for tight labels (chart legends, the landscape's key). */
const SHORT: Record<string, string> = {
  "London range breakout": "London range",
  "NY opening range breakout": "NY opening range",
  "NR7 breakout": "NR7",
  "Daily breakout swing": "Daily breakout",
  "Turtle 55/20 breakout": "Turtle 55/20",
  "Liquidity Sweep + MSS": "Sweep + MSS",
  "Previous Day High/Low Reversal": "Prev. day high/low",
  "Supply and Demand": "Supply & demand",
  "Liquidity sweep + BOS": "Sweep + BOS",
  "Fair value gap retest": "FVG retest",
  "Inverse FVG (IFVG)": "Inverse FVG",
  "Bollinger squeeze breakout": "Squeeze breakout",
  "RSI bullish divergence": "RSI bull div.",
  "RSI bearish divergence": "RSI bear div.",
};
export const shortName = (s: string) => SHORT[s] ?? s;

export const VERDICT_RANK: Record<Verdict, number> = { keep: 0, watch: 1, off: 2 };

/** One trade's result in R: profit over the money its stop put at risk at entry, or null without a stop. */
export function closedR(t: ClosedTrade): number | null {
  const unit = rUnit(t);
  if (!unit) return null;
  const risk = unit * (t.manage?.lots0 ?? t.lots) * instrumentMeta(t.symbol).lotMultiplier;
  return risk > 0 ? t.pnl / risk : null;
}

export interface LiveStats {
  trades: number;
  winRate: number;
  avgR: number | null;
  totalR: number;
  pnl: number;
}

/** The bot's closed paper trades for each strategy, measured as the review measures a backtest. */
export function liveByStrategy(closed: ClosedTrade[]): Map<string, LiveStats> {
  const groups = new Map<string, ClosedTrade[]>();
  for (const t of closed) {
    if (!t.strategy || t.reason === "import") continue;
    const bot = t.origin === "strategy" || t.origin === "bot" || t.id.startsWith("srv-");
    if (!bot) continue;
    // A half closed by hand counts with its trade, not as one more trade.
    const name = t.strategy.replace(/^Runner: /, "");
    groups.set(name, [...(groups.get(name) ?? []), t]);
  }
  const out = new Map<string, LiveStats>();
  for (const [name, ts] of groups) {
    const whole = ts.filter((t) => !t.id.includes("~"));
    const rs = ts.map(closedR).filter((r): r is number => r !== null);
    const totalR = rs.reduce((a, b) => a + b, 0);
    out.set(name, {
      trades: whole.length,
      winRate: whole.length ? (whole.filter((t) => t.pnl > 0).length / whole.length) * 100 : 0,
      avgR: whole.length && rs.length ? totalR / whole.length : null,
      totalR,
      pnl: ts.reduce((a, t) => a + t.pnl, 0),
    });
  }
  return out;
}

export interface Change {
  /** Total R now less total R at the previous review. */
  totalR: number;
  trades: number;
  /** The verdict before, when it changed. */
  wasVerdict: Verdict | null;
}

/** What moved for each strategy since the review before. */
export function changesSince(now: ReviewReport, before: ReviewReport | null): Map<string, Change> {
  const out = new Map<string, Change>();
  if (!before) return out;
  const old = new Map(before.strategies.map((s) => [s.name, s]));
  for (const s of now.strategies) {
    const o = old.get(s.name);
    if (!o) continue;
    out.set(s.name, {
      totalR: Math.round((s.totalR - o.totalR) * 10) / 10,
      trades: s.trades - o.trades,
      wasVerdict: o.verdict !== s.verdict ? o.verdict : null,
    });
  }
  return out;
}

export interface Headline {
  strategies: number;
  keep: ReviewStrategy[];
  trades: number;
  years: number;
}

export function headline(r: ReviewReport): Headline {
  const ys = r.strategies.flatMap((s) => s.byYear.map((y) => y.year));
  return {
    strategies: r.strategies.length,
    keep: r.strategies.filter((s) => s.verdict === "keep"),
    trades: r.strategies.reduce((a, s) => a + s.trades, 0),
    years: ys.length ? Math.max(...ys) - Math.min(...ys) + 1 : 0,
  };
}

/** "A, B and C". */
export const listOf = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? "none") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
