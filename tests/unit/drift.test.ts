import { describe, expect, it } from "vitest";
import type { ClosedTrade } from "@/lib/desk";
import { driftOf, driftText, liveRs } from "@/lib/drift";
import type { ReviewReport, ReviewStrategy } from "@/lib/review";

// 0.5 lot with a $10 stop: 1R is $500.
const trade = (i: number, r: number, o: Partial<ClosedTrade> = {}): ClosedTrade => ({
  id: `srv-${i}`,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4020,
  openedAt: i,
  exit: 4000 + r * 10,
  pnl: r * 500,
  closedAt: i + 1,
  strategy: "Daily breakout swing",
  origin: "strategy",
  ...o,
});
const strat = (o: Partial<ReviewStrategy> = {}): ReviewStrategy => ({
  name: "Daily breakout swing",
  group: "Desk plan",
  traded: true,
  from: 0,
  to: 1,
  trades: 229,
  winRate: 44,
  profitFactor: 1.64,
  avgR: 0.22,
  totalR: 50.6,
  maxDrawdownPct: 2.5,
  returnPct: 25,
  profitableYears: 15,
  years: 18,
  recentR: 19,
  recentTrades: 36,
  last12R: 8,
  byYear: [],
  verdict: "keep",
  reasons: [],
  ...o,
});
const report = (
  o: Partial<ReviewStrategy> = {},
  years = 17,
): Pick<ReviewReport, "strategies" | "dataFrom" | "dataTo"> => ({
  dataFrom: Date.UTC(2009, 0, 1),
  dataTo: Date.UTC(2009 + years, 0, 1),
  strategies: [strat(o)],
});
/** n trades alternating between a win and a loss, averaging `avg` R. */
const run = (n: number, avg: number, spread = 1.5) =>
  Array.from({ length: n }, (_, i) => trade(i, avg + (i % 2 ? spread : -spread)));

describe("live results against the backtest", () => {
  it("counts each bot trade once, adding up a trade closed in parts, and leaves out other trades", () => {
    const rs = liveRs([
      trade(1, 1),
      trade(2, 1, { id: "srv-2~half" }),
      trade(2, 0.5),
      trade(3, 2, { origin: "manual", id: "m-3" }),
      trade(4, 2, { reason: "import" }),
      trade(5, -1, { strategy: "Runner: Turtle 55/20 breakout", id: "t-5" }),
    ]);
    expect(rs.get("Daily breakout swing")).toEqual([1, 1.5]);
    expect(rs.get("Turtle 55/20 breakout")).toEqual([-1]);
  });

  it("reports a strategy clearly behind its backtest once it has 20 trades", () => {
    const behind = run(30, -0.5);
    const [d] = driftOf(behind, report());
    expect(d).toMatchObject({ strategy: "Daily breakout swing", trades: 30, backtestAvgR: 0.22 });
    expect(d.liveAvgR).toBeCloseTo(-0.5);
    expect(d.t).toBeLessThan(-2);
    expect(driftText(d)).toMatch(
      /^Daily breakout swing is clearly behind its backtest.*-0.50R a trade over 30 live trades, against \+0.22R/,
    );
    // 19 trades: too few to say.
    expect(driftOf(behind.slice(0, 19), report())).toEqual([]);
  });

  it("stays quiet for results within chance of the backtest", () => {
    // A little worse, with the usual swings of a breakout system: not clearly behind.
    expect(driftOf(run(30, 0), report())).toEqual([]);
    expect(driftOf(run(30, 0.3), report())).toEqual([]);
  });

  it("compares only with a trusted review and a backtest with enough trades", () => {
    const behind = run(30, -0.5);
    expect(driftOf(behind, report({}, 1))).toEqual([]); // a review on one year of history
    expect(driftOf(behind, report({ trades: 40 }))).toEqual([]);
    expect(driftOf(behind, report({ error: "failed" }))).toEqual([]);
  });
});
