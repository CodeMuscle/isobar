import { describe, expect, it } from "vitest";
import { asClosed, backtest, type Costs } from "@/lib/backtest";
import { BASE_PARAMS, summarize, type Params } from "@/lib/rulebook";
import { stats } from "@/lib/account";
import type { Candle } from "@/lib/types";

// Monday 14 Dec 2026, 13:00 UTC: London and New York are both open for the next few hours.
const START = Date.UTC(2026, 11, 14, 13) / 1000;
const flat = (n: number, price = 100): Candle[] =>
  Array.from({ length: n }, (_, i) => ({
    time: START - (n - i) * 300,
    open: price,
    high: price + 0.5,
    low: price - 0.5,
    close: price,
  }));
const bar = (i: number, o: number, h: number, l: number, c: number): Candle => ({
  time: START + i * 300,
  open: o,
  high: h,
  low: l,
  close: c,
});

const P: Params = {
  ...BASE_PARAMS,
  entry: "breakout",
  direction: "long",
  useTrend: false,
  useRsi: false,
  newsFilter: false,
  stopType: "atr",
  atrMult: 1,
  targetRR: 2,
  riskPct: 1,
  sessions: { asian: true, london: true, newyork: true },
};
const NO_COSTS: Costs = { balance: 10_000, riskPct: null, spread: 0, commission: 0, slippage: 0 };

describe("backtest", () => {
  it("fills at the next bar's open and exits at the target", async () => {
    const c = [
      ...flat(80),
      bar(0, 100, 102.2, 100, 102),
      bar(1, 102, 102.3, 101.6, 102.1),
      bar(2, 102.1, 104.5, 102, 104.4),
      bar(3, 104.4, 104.5, 104, 104.2),
    ];
    const r = await backtest(c, P, NO_COSTS, { tf: "5m" });
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t.entry).toBe(102);
    expect(t.stop).toBeLessThan(102);
    expect(t.target).toBeCloseTo(102 + (102 - t.stop) * 2, 6);
    expect(t.reason).toBe("target");
    expect(t.pnl).toBeGreaterThan(0);
    // risk 1% of 10,000 = $100 at ~1 point of stop on 100 oz lots: about 1 lot
    expect(t.lots).toBeGreaterThan(0.5);
    expect(t.lots).toBeLessThanOrEqual(1.5);
  });

  it("counts the stop first when one bar touches both", async () => {
    const c = [...flat(80), bar(0, 100, 102.2, 100, 102), bar(1, 102, 110, 90, 100)];
    const r = await backtest(c, P, NO_COSTS, { tf: "5m" });
    expect(r.trades[0].reason).toBe("stop");
    expect(r.trades[0].pnl).toBeLessThan(0);
  });

  it("charges spread, slippage and commission", async () => {
    const c = [
      ...flat(80),
      bar(0, 100, 102.2, 100, 102),
      bar(1, 102, 102.3, 101.6, 102.1),
      bar(2, 102.1, 104.5, 102, 104.4),
      bar(3, 104.4, 104.5, 104, 104.2),
    ];
    const free = (await backtest(c, P, NO_COSTS, { tf: "5m" })).trades[0];
    const paid = (await backtest(c, P, { ...NO_COSTS, spread: 0.2, slippage: 0.05, commission: 7 }, { tf: "5m" }))
      .trades[0];
    expect(paid.entry).toBeCloseTo(102.25, 6);
    expect(paid.pnl).toBeLessThan(free.pnl);
  });

  it("respects direction and the daily cap", async () => {
    const down = [...flat(80), bar(0, 100, 100, 97.8, 98), bar(1, 98, 98.2, 97.5, 97.9)];
    expect((await backtest(down, P, NO_COSTS, { tf: "5m" })).trades).toHaveLength(0);
    expect((await backtest(down, { ...P, direction: "both" }, NO_COSTS, { tf: "5m" })).trades[0].side).toBe(-1);

    const many = [...flat(80)];
    for (let i = 0; i < 12; i++)
      many.push(
        bar(i * 2, 100 + i * 3, 102 + i * 3, 100 + i * 3, 102 + i * 3),
        bar(i * 2 + 1, 102 + i * 3, 103 + i * 3, 101 + i * 3, 102.5 + i * 3),
      );
    const r = await backtest(many, { ...P, maxPerDay: 2, timeExit: 1 }, NO_COSTS, { tf: "5m" });
    expect(r.trades.length).toBe(2);
    expect(r.skipped["Daily trade cap"]).toBeGreaterThan(0);
  });

  it("feeds the account statistics", async () => {
    const c = [
      ...flat(80),
      bar(0, 100, 102.2, 100, 102),
      bar(1, 102, 102.3, 101.6, 102.1),
      bar(2, 102.1, 104.5, 102, 104.4),
    ];
    const r = await backtest(c, P, NO_COSTS, { tf: "5m" });
    const s = stats(asClosed(r.trades), 10_000);
    expect(s.trades).toBe(1);
    expect(s.wins).toBe(1);
    expect(r.equity[r.equity.length - 1].equity).toBeCloseTo(10_000 + r.trades[0].pnl, 6);
  });
});

describe("rulebook", () => {
  it("summarizes the settings in plain words", () => {
    const rows = Object.fromEntries(summarize(BASE_PARAMS));
    expect(rows.Trend).toBe("EMA 20 above EMA 50");
    expect(rows.Direction).toBe("Buys only");
    expect(rows.Sessions).toBe("London, New York");
  });
});

describe("playbook rulebook entries", () => {
  it("seeds the three gold setups as valid scanner strategies", async () => {
    const { starterRulebook, rulebookSchema } = await import("@/lib/rulebook");
    const book = starterRulebook(0);
    expect(rulebookSchema.safeParse(book).success).toBe(true);
    const play = book.filter((s) => s.id.startsWith("playbook-"));
    expect(play.map((s) => s.versions[0].params.scanner)).toEqual([
      "Liquidity Sweep + MSS",
      "Previous Day High/Low Reversal",
      "Supply and Demand",
    ]);
    expect(play.every((s) => s.versions[0].params.entry === "scanner")).toBe(true);
  });
});
