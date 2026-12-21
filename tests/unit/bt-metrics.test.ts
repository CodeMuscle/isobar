import { describe, expect, it } from "vitest";
import type { BtTrade } from "@/lib/backtest";
import { btMetrics, fingerprint, splitSample, tradeR } from "@/lib/bt-metrics";
import type { Candle } from "@/lib/types";

const H = 3_600_000;
const trade = (i: number, pnl: number, side: 1 | -1 = 1): BtTrade => ({
  side,
  entryIndex: i,
  exitIndex: i + 1,
  entryTime: i * H,
  exitTime: i * H + 2 * H,
  entry: 2000,
  exit: 2000,
  stop: 1990,
  target: 2020,
  lots: 1,
  pnl,
  cost: 50,
  reason: pnl > 0 ? "target" : "stop",
  condition: "Ranging",
});

describe("btMetrics", () => {
  it("counts streaks, costs and extremes", () => {
    const m = btMetrics(
      [trade(0, 500), trade(1, 500), trade(2, -1000), trade(3, -1000), trade(4, -1000), trade(5, 2000, -1)],
      10_000,
    );
    expect(m.longestWinStreak).toBe(2);
    expect(m.longestLossStreak).toBe(3);
    expect(m.costs).toBe(300);
    expect(m.largestWin).toBe(2000);
    expect(m.largestLoss).toBe(-1000);
    expect(m.returnPct).toBeCloseTo(0);
    expect(m.medianHoldMs).toBe(2 * H);
    expect(m.shorts).toEqual({ trades: 1, net: 2000 });
    expect(m.sample).toBe("tiny");
    // Under 30 trades no ratio is shown.
    expect(m.sharpe).toBeNull();
    expect(m.sortino).toBeNull();
  });

  it("gives Sharpe and Sortino only with enough trades", () => {
    const ts = Array.from({ length: 40 }, (_, i) => trade(i, i % 2 ? 2000 : -1000));
    const m = btMetrics(ts, 10_000);
    expect(m.sample).toBe("ok");
    // R: +2 and -1 alternating. Mean 0.5.
    expect(tradeR(ts[1])).toBe(2);
    expect(m.sharpe).toBeCloseTo(0.5 / Math.sqrt((40 * 2.25) / 39), 6);
    expect(m.sortino).toBeCloseTo(0.5 / Math.sqrt(20 / 40), 6);
  });
});

describe("splitSample", () => {
  const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
    time: i * 3600,
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
  }));
  it("cuts by time and carries the balance forward", () => {
    const ts = [trade(10, 100), trade(65, 200), trade(75, -50), trade(90, 300)];
    const parts = splitSample(candles, ts, 1000, 0.7)!;
    expect(parts[0].trades).toHaveLength(2);
    expect(parts[1].trades).toHaveLength(2);
    expect(parts[1].balance).toBe(1300);
    expect(parts[1].from).toBe(70 * H);
  });
});

describe("fingerprint", () => {
  it("changes when a price changes", () => {
    const a: Candle[] = [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5 }];
    const b: Candle[] = [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.51 }];
    expect(fingerprint(a)).toBe(fingerprint([...a]));
    expect(fingerprint(a)).not.toBe(fingerprint(b));
  });
});
