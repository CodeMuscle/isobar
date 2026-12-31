import { closedR } from "./build-report";
import type { ClosedTrade } from "./desk";
import { historyShortfall, KEEP_RULES, type ReviewReport } from "./review";

/** Live trades a strategy needs before its results are compared with its backtest. */
export const DRIFT_MIN_TRADES = 20;
/** How far below the backtest, in standard errors of the live average, counts as falling behind (about 1 in 40 by chance). */
export const DRIFT_T = -2;
/** The server checks at most this often. */
export const DRIFT_EVERY_MS = 6 * 3_600_000;
/** Once a strategy is reported, it is reported again only after this many more trades, if still behind. */
export const DRIFT_REPEAT_TRADES = 10;

export interface Drift {
  strategy: string;
  trades: number;
  liveAvgR: number;
  backtestAvgR: number;
  /** The live average's distance below the backtest's, in standard errors. */
  t: number;
}

/**
 * The bot's closed trades for each strategy, one R result per trade: a trade closed in parts (half at 2R, or a
 * half closed by hand) counts once, with its parts added up. Trades by hand, the agent or an import don't count.
 */
export function liveRs(closed: ClosedTrade[]): Map<string, number[]> {
  const byTrade = new Map<string, { name: string; r: number }>();
  for (const t of closed) {
    if (!t.strategy || t.reason === "import") continue;
    if (!(t.origin === "strategy" || t.origin === "bot" || t.id.startsWith("srv-"))) continue;
    const r = closedR(t);
    if (r === null) continue;
    const id = t.id.split("~")[0];
    const name = t.strategy.replace(/^Runner: /, "");
    const cur = byTrade.get(id);
    if (cur) cur.r += r;
    else byTrade.set(id, { name, r });
  }
  const out = new Map<string, number[]>();
  for (const { name, r } of byTrade.values()) out.set(name, [...(out.get(name) ?? []), r]);
  return out;
}

/**
 * Strategies whose live results are clearly worse than their backtest: at least DRIFT_MIN_TRADES live trades, and
 * a live average R more than two standard errors below the backtest's. Only against a report built on enough
 * history, and only for strategies the backtest tested on enough trades.
 */
export function driftOf(
  closed: ClosedTrade[],
  report: Pick<ReviewReport, "strategies" | "dataFrom" | "dataTo">,
): Drift[] {
  if (historyShortfall(report)) return [];
  const live = liveRs(closed);
  const out: Drift[] = [];
  for (const s of report.strategies) {
    if (s.error || s.trades < KEEP_RULES.minTrades) continue;
    const rs = live.get(s.name);
    if (!rs || rs.length < DRIFT_MIN_TRADES) continue;
    const n = rs.length;
    const mean = rs.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(rs.reduce((a, r) => a + (r - mean) ** 2, 0) / (n - 1));
    const t = sd > 0 ? (mean - s.avgR) / (sd / Math.sqrt(n)) : mean < s.avgR ? -Infinity : 0;
    if (t <= DRIFT_T)
      out.push({ strategy: s.name, trades: n, liveAvgR: mean, backtestAvgR: s.avgR, t: Math.max(t, -99) });
  }
  return out;
}

const signed = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`;

/** The alert's text. */
export function driftText(d: Drift): string {
  return `${d.strategy} is clearly behind its backtest: ${signed(d.liveAvgR)} a trade over ${d.trades} live trades, against ${signed(d.backtestAvgR)} tested (${Math.abs(d.t).toFixed(1)} standard errors below). The bot keeps trading it until you switch it off.`;
}
