import { describe, expect, it } from "vitest";
import type { Position } from "@/lib/desk";
import { managePlan, managedPnl } from "@/lib/plan-manage";
import { planGate } from "@/lib/plan-runner";
import { strategyDay } from "@/lib/runner";
import {
  dailyBreakout,
  DEFAULT_PLAN_RULES,
  londonRange,
  manageFor,
  mergeBars,
  newsBlackout,
  riskLots,
  trendPullback,
  type PlanSetup,
} from "@/lib/strategies/desk-plans";
import { ema } from "@/lib/strategies/indicators";
import type { CalendarEvent, Candle } from "@/lib/types";

const bar = (time: number, open: number, high: number, low: number, close: number): Candle => ({
  time,
  open,
  high,
  low,
  close,
});

// A 4H boundary: Monday 14 Dec 2026, 00:00 UTC.
const T0 = Date.UTC(2026, 11, 14) / 1000;

/** 260 rising 4H bars ending at T0, and 100 rising 1H bars whose last one dips to the 20 EMA and closes back up. */
function trendBars(dir: 1 | -1, h4Count = 260) {
  const h4 = Array.from({ length: h4Count }, (_, i) => {
    const c = 2000 + dir * i * 2;
    return bar(T0 - (h4Count - i) * 14_400, c - dir, c + 1.5, c - 1.5, c);
  });
  const h1: Candle[] = Array.from({ length: 99 }, (_, k) => {
    const c = 2400 + dir * k;
    return bar(T0 - (100 - k) * 3600, c - dir * 0.5, c + 0.6, c - 0.6, c);
  });
  const e20 = ema(
    h1.map((k) => k.close),
    20,
  ).at(-1)!;
  const open = e20 - dir * 0.5;
  const close = e20 + dir * 5;
  const extreme = e20 - dir * 2;
  h1.push(bar(T0 - 3600, open, Math.max(open, close, extreme) + 0.5, Math.min(open, close, extreme) - 0.5, close));
  return { h4, h1 };
}

describe("trend pullback", () => {
  it("buys a 1H pullback to the 20 EMA in a 4H uptrend, half off at 2R", () => {
    const { h4, h1 } = trendBars(1);
    const { setups, waiting } = trendPullback(h1, h4, T0 + 1);
    expect(waiting).toBeNull();
    const s = setups.at(-1)!;
    expect(s).toMatchObject({ strategy: "Trend pullback", direction: "long", time: T0 - 3600, tf: "1h" });
    const r = s.entry! - s.stop!;
    expect(r).toBeGreaterThan(0);
    expect(s.target).toBeCloseTo(s.entry! + 2 * r, 1);
    expect(s.spec).toMatchObject({ partialR: 2, trailFromStart: false, exitBy: null });
  });

  it("sells the mirror image, and stays out against the 4H trend", () => {
    const down = trendBars(-1);
    expect(trendPullback(down.h1, down.h4, T0 + 1).setups.at(-1)).toMatchObject({ direction: "short" });
    // 1H dips and closes up, but 4H is falling: no long.
    const up = trendBars(1);
    const fall = trendBars(-1).h4;
    expect(trendPullback(up.h1, fall, T0 + 1).setups.filter((s) => s.direction === "long")).toHaveLength(0);
  });

  it("waits, and says so, until 201 closed 4H bars are there for the 200 EMA", () => {
    const { h4, h1 } = trendBars(1, 181);
    const res = trendPullback(h1, h4, T0 + 1);
    expect(res.setups).toHaveLength(0);
    expect(res.waiting).toMatch(/181 of 201/);
  });

  it("never reads a bar that is still forming", () => {
    const { h4, h1 } = trendBars(1);
    expect(trendPullback(h1, h4, T0 - 10).setups.some((s) => s.time === T0 - 3600)).toBe(false);
  });
});

describe("London range breakout", () => {
  const D = T0; // a Monday; New York is on EST, so its 5 PM close is 22:00 UTC
  const daily = (range: number) =>
    Array.from({ length: 20 }, (_, i) => bar(D - (20 - i) * 86_400, 2000, 2000 + range / 2, 2000 - range / 2, 2000));
  const m15 = (breakAt: number, close: number) => {
    const out: Candle[] = [];
    for (let t = D; t < D + 12 * 3600; t += 900) {
      if (t < D + 7 * 3600)
        out.push(bar(t, 2005, 2010, 2000, 2005)); // the Asian range: 2000–2010
      else if (t === breakAt) out.push(bar(t, 2008, close + 1, 2007, close));
      else out.push(bar(t, 2005, 2008, 2002, 2005));
    }
    return out;
  };

  it("buys the first close above the Asian range after 1:30 PM IST, stop at its low, out by the NY close", () => {
    const s = londonRange(m15(D + 8 * 3600 + 900, 2012), daily(40), D + 12 * 3600, DEFAULT_PLAN_RULES);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ direction: "long", status: "active", entry: 2012, stop: 2000, target: 2027 });
    expect(s[0].spec.exitBy).toBe((D + 22 * 3600) * 1000);
  });

  it("ignores a break before London opens", () => {
    expect(londonRange(m15(D + 7 * 3600 + 1800, 2014), daily(40), D + 12 * 3600, DEFAULT_PLAN_RULES)).toHaveLength(0);
  });

  it("skips a day whose Asian range is unusually wide against the 14-day ATR, and says why", () => {
    const s = londonRange(m15(D + 8 * 3600, 2012), daily(12), D + 12 * 3600, DEFAULT_PLAN_RULES);
    expect(s).toHaveLength(1);
    expect(s[0].status).toBe("watch");
    expect(s[0].reason).toMatch(/Skipped: .*above the 60% limit/);
  });
});

describe("daily breakout swing", () => {
  it("buys a close above the 20-day high with a 2× ATR stop, no target, trailing from the start", () => {
    const d1 = Array.from({ length: 30 }, (_, i) => bar(T0 - (31 - i) * 86_400, 2000, 2005, 1995, 2000));
    d1.push(bar(T0 - 86_400, 2000, 2022, 1999, 2020));
    const s = dailyBreakout(d1, T0 + 1).at(-1)!;
    expect(s).toMatchObject({ direction: "long", entry: 2020, target: null, tf: "1d" });
    expect(s.spec).toMatchObject({ trailR: 1, trailFromStart: true });
    expect(2020 - s.stop!).toBeGreaterThan(19);
  });
});

const position = (over: Partial<Position> = {}): Position => ({
  id: "p",
  symbol: "XAUUSD",
  side: 1,
  lots: 1,
  entry: 100,
  stop: 90,
  target: 120,
  openedAt: 0,
  strategy: "Trend pullback",
  ...over,
});

describe("plan trade management", () => {
  it("takes half at 2R, moves the stop to entry, trails the rest and closes it on the trail", () => {
    let p = position({
      manage: manageFor({ partialR: 2, trailR: 1.5, trailFromStart: false, exitBy: null }, 1, 100, 90, 1),
    });
    const a = managePlan(p, { open: 110, high: 121, low: 109, close: 118 }, 1);
    expect(a.partial).toEqual({ price: 120, lots: 0.5, pnl: 1000 });
    expect(a.next).toMatchObject({ lots: 0.5, target: null });
    // The trail (15) runs from the bar's best (121) at once, never below entry.
    expect(a.next.stop).toBe(106);
    p = a.next;
    p = managePlan(p, { open: 120, high: 140, low: 119, close: 139 }, 2).next;
    expect(p.stop).toBe(125);
    const out = managePlan(p, { open: 130, high: 131, low: 124, close: 126 }, 3);
    expect(out.exit).toEqual({ price: 125, at: 3, reason: "stop" });
    expect(managedPnl(out.next, 125)).toBe(1250 + 1000);
  });

  it("reads a bar that hits both stop and the 2R level as a stop", () => {
    const p = position({
      manage: manageFor({ partialR: 2, trailR: 1.5, trailFromStart: false, exitBy: null }, 1, 100, 90, 1),
    });
    expect(managePlan(p, { open: 100, high: 125, low: 89, close: 100 }, 1).exit?.reason).toBe("stop");
  });

  it("closes at the New York close, and trails a swing trade from the start", () => {
    const timed = position({
      manage: manageFor({ partialR: null, trailR: null, trailFromStart: false, exitBy: 5000 }, 1, 100, 90, 1),
    });
    expect(managePlan(timed, { open: 104, high: 104, low: 104, close: 104 }, 5000).exit).toEqual({
      price: 104,
      at: 5000,
      reason: "time",
    });
    const swing = position({
      target: null,
      stop: 80,
      manage: manageFor({ partialR: null, trailR: 1, trailFromStart: true, exitBy: null }, 1, 100, 80, 1),
    });
    expect(managePlan(swing, { open: 101, high: 110, low: 100, close: 109 }, 1).next.stop).toBe(90);
    const short = position({
      side: -1,
      target: null,
      stop: 120,
      manage: manageFor({ partialR: null, trailR: 1, trailFromStart: true, exitBy: null }, -1, 100, 120, 1),
    });
    expect(managePlan(short, { open: 99, high: 100, low: 90, close: 91 }, 1).next.stop).toBe(110);
  });
});

describe("shared plan rules", () => {
  const ev = (title: string, time: number, currency = "USD"): CalendarEvent => ({
    id: title,
    time,
    currency,
    title,
    impact: "high",
    forecast: null,
    previous: null,
    actual: null,
  });

  it("stays out 30 minutes either side of US CPI, NFP and FOMC only", () => {
    const t = 1_000_000_000;
    const events = [ev("CPI m/m", t), ev("Retail Sales m/m", t + 4e6), ev("CPI y/y", t + 9e6, "EUR")];
    expect(newsBlackout(events, t + 29 * 6e4, 30)?.title).toBe("CPI m/m");
    expect(newsBlackout(events, t - 30 * 6e4, 30)?.title).toBe("CPI m/m");
    expect(newsBlackout(events, t + 31 * 6e4, 30)).toBeNull();
    expect(newsBlackout(events, t + 4e6, 30)).toBeNull();
    expect(newsBlackout(events, t + 9e6, 30)).toBeNull();
    expect(newsBlackout([ev("Non-Farm Employment Change", t)], t, 30)).not.toBeNull();
    expect(newsBlackout([ev("FOMC Statement", t)], t, 30)).not.toBeNull();
    expect(newsBlackout([ev("Federal Funds Rate", t)], t, 30)).not.toBeNull();
  });

  it("sizes a trade to risk the set share of the balance", () => {
    expect(riskLots(50_000, 0.5, 2000, 1990)).toBe(0.25);
    expect(riskLots(50_000, 1, 2000, 1990)).toBe(0.5);
    expect(riskLots(1_000, 0.5, 2000, 1900)).toBe(0);
  });

  it("refuses a plan entry inside the news window or below the minimum lot, and sizes the rest", () => {
    const x = { strategy: "Trend pullback", direction: "long", entry: 2000, stop: 1990, spec: {} } as PlanSetup;
    const now = 1_000_000_000;
    expect(planGate(x, DEFAULT_PLAN_RULES, [ev("CPI m/m", now + 6e5)], now, 50_000, 2000)).toMatchObject({
      ok: false,
      why: expect.stringMatching(/CPI m\/m at .* IST: no plan entries 30 min either side/),
    });
    expect(planGate(x, DEFAULT_PLAN_RULES, [], now, 1_000, 2000)).toMatchObject({ ok: false });
    expect(planGate(x, DEFAULT_PLAN_RULES, [], now, 50_000, 2000)).toMatchObject({ ok: true, lots: 0.25 });
  });

  it("opens a Turtle trade at half size while Daily breakout swing holds the same move", () => {
    const now = 1_000_000_000;
    const turtle = {
      strategy: "Turtle 55/20 breakout",
      direction: "long",
      entry: 2000,
      stop: 1990,
      spec: {},
    } as PlanSetup;
    const daily = (side: 1 | -1, symbol: Position["symbol"] = "XAUUSD") => ({
      strategy: "Daily breakout swing",
      side,
      symbol,
    });
    const gate = (open: Parameters<typeof planGate>[6]) =>
      planGate(turtle, DEFAULT_PLAN_RULES, [], now, 50_000, 2000, open);
    expect(gate([])).toMatchObject({ ok: true, lots: 0.25 });
    expect(gate([])).not.toHaveProperty("note");
    expect(gate([daily(1)])).toMatchObject({
      ok: true,
      lots: 0.12,
      note: "0.25% risk, half size: Daily breakout swing already holds this move",
    });
    // Only the same direction on gold counts.
    expect(gate([daily(-1)])).toMatchObject({ lots: 0.25 });
    expect(gate([daily(1, "BTCUSD")])).toMatchObject({ lots: 0.25 });
    // A plan holding the move doesn't halve itself, nor any other plan.
    expect(
      planGate({ ...turtle, strategy: "Daily breakout swing" }, DEFAULT_PLAN_RULES, [], now, 50_000, 2000, [daily(1)]),
    ).toMatchObject({ lots: 0.25 });
    expect(
      planGate({ ...turtle, strategy: "Trend pullback" }, DEFAULT_PLAN_RULES, [], now, 50_000, 2000, [daily(1)]),
    ).toMatchObject({ lots: 0.25 });
    // Below the minimum lot at half size: refused, saying why.
    expect(planGate(turtle, DEFAULT_PLAN_RULES, [], now, 3_000, 2000, [daily(1)])).toMatchObject({
      ok: false,
      why: expect.stringContaining("half size: Daily breakout swing already holds this move"),
    });
  });

  it("opens a Daily breakout swing trade at half size while a Turtle trade holds the same move", () => {
    const now = 1_000_000_000;
    const daily = {
      strategy: "Daily breakout swing",
      direction: "short",
      entry: 2000,
      stop: 2010,
      spec: {},
    } as PlanSetup;
    const held = (side: 1 | -1) => [{ strategy: "Turtle 55/20 breakout", side, symbol: "XAUUSD" as const }];
    expect(planGate(daily, DEFAULT_PLAN_RULES, [], now, 50_000, 2000, held(-1))).toMatchObject({
      ok: true,
      lots: 0.12,
      note: "0.25% risk, half size: Turtle 55/20 breakout already holds this move",
    });
    expect(planGate(daily, DEFAULT_PLAN_RULES, [], now, 50_000, 2000, held(1))).toMatchObject({ lots: 0.25 });
  });

  it("stops a plan for the day after two losses", () => {
    const now = Date.UTC(2026, 11, 14, 12);
    const loss = (i: number) => ({
      ...position({ id: `l${i}`, origin: "strategy" as const, openedAt: now - 4e6 + i }),
      exit: 90,
      pnl: -100,
      closedAt: now - 3e6 + i,
    });
    const desk = { open: [], closed: [loss(1), loss(2)] };
    expect(strategyDay(desk, "Trend pullback", now, 2)).toMatchObject({
      status: "done-losses",
      detail: "Two losses: done for today",
    });
    expect(strategyDay(desk, "Trend pullback", now).status).toBe("ready");
  });

  it("keeps saved 4H bars and lets a fresh copy of a bar win", () => {
    const saved = [bar(1, 1, 1, 1, 1), bar(2, 2, 2, 2, 2)];
    expect(mergeBars(saved, [bar(2, 3, 3, 3, 3), bar(3, 4, 4, 4, 4)]).map((k) => k.close)).toEqual([1, 3, 4]);
    expect(mergeBars(saved, [bar(3, 4, 4, 4, 4)], 2).map((k) => k.time)).toEqual([2, 3]);
  });
});

describe("plan backtest", () => {
  const costs = { balance: 50_000, riskPct: null, spread: 0.2, commission: 7, slippage: 0.05 };

  it("says what history the trend pullback needs instead of running on too little", async () => {
    const { planBacktest } = await import("@/lib/plan-backtest");
    const h1 = Array.from({ length: 300 }, (_, i) => bar(T0 + i * 3600, 2000, 2001, 1999, 2000));
    const res = await planBacktest(h1, "Trend pullback", DEFAULT_PLAN_RULES, costs);
    expect(res.trades).toHaveLength(0);
    expect(Object.keys(res.skipped)[0]).toMatch(/needs about 250 4H bars.*Import longer 1H history/);
  });

  it("trades a waving uptrend on 1H bars, risk-sized, with the P&L adding up to the equity", async () => {
    const { planBacktest } = await import("@/lib/plan-backtest");
    // Two months of 1H bars: a steady climb with a 30-bar wave, so price keeps dipping to the 20 EMA.
    const h1 = Array.from({ length: 1500 }, (_, i) => {
      const c = 2000 + i * 0.4 + 6 * Math.sin((i / 30) * 2 * Math.PI);
      const o = c - 0.4 - 1.2 * Math.cos((i / 30) * 2 * Math.PI);
      return bar(T0 + i * 3600, o, Math.max(o, c) + 1, Math.min(o, c) - 1, c);
    });
    const res = await planBacktest(h1, "Trend pullback", DEFAULT_PLAN_RULES, costs);
    expect(res.trades.length).toBeGreaterThan(3);
    expect(res.trades.every((t) => t.side === 1)).toBe(true);
    let equity = 50_000;
    for (const t of res.trades) {
      // At most 0.5% of the equity before the trade, and within a lot step of it.
      const risk = Math.abs(t.entry - t.stop) * t.lots * 100;
      expect(risk).toBeLessThanOrEqual(equity * 0.005 + 1e-6);
      expect(risk + Math.abs(t.entry - t.stop) * 0.01 * 100).toBeGreaterThan(equity * 0.005);
      equity += t.pnl;
    }
    const sum = res.trades.reduce((a, t) => a + t.pnl, 0);
    expect(res.equity.at(-1)!.equity).toBeCloseTo(50_000 + sum, 6);
  });

  it("folds 5M bars to 15M for the London range breakout and closes by the New York close", async () => {
    const { planBacktest } = await import("@/lib/plan-backtest");
    const m5: Candle[] = [];
    for (let d = 0; d < 25; d++) {
      const D = T0 - 30 * 86_400 + d * 86_400;
      for (let t = D; t < D + 23 * 3600; t += 300) {
        const h = (t - D) / 3600;
        // Quiet Asia (2000–2010), a break up after 08:00 UTC, then a drift that never reaches the target.
        const c = h < 7 ? 2005 + 4 * Math.sin(t / 900) : h < 8 ? 2006 : 2012;
        m5.push(bar(t, c, c + 1, c - 1, c));
      }
    }
    const res = await planBacktest(m5, "London range breakout", { ...DEFAULT_PLAN_RULES, wideRange: 2 }, costs);
    expect(res.trades.length).toBeGreaterThan(10);
    expect(res.trades.every((t) => t.reason === "time")).toBe(true);
    expect(res.candles![1].time - res.candles![0].time).toBe(900);
  });
});

describe("Turtle 55/20 and the backtest-only plans", () => {
  const costs = { balance: 50_000, riskPct: null, spread: 0.2, commission: 7, slippage: 0.05 };
  const flat = (n: number, from: number) =>
    Array.from({ length: n }, (_, i) => bar(from + i * 86_400, 2000, 2005, 1995, 2000));

  it("buys a close above the 55-day high with a 2N stop and a 20-day channel exit", async () => {
    const { turtle } = await import("@/lib/strategies/desk-plans");
    const d1 = flat(60, T0 - 61 * 86_400);
    d1.push(bar(T0 - 86_400, 2000, 2022, 1999, 2020));
    const s = turtle(d1, T0 + 1).at(-1)!;
    expect(s).toMatchObject({ strategy: "Turtle 55/20 breakout", direction: "long", entry: 2020, target: null });
    expect(s.spec).toMatchObject({ channel: 20, trailR: null });
    expect(manageFor(s.spec, 1, 2020, s.stop!, 0.1).channel).toBe(20);
    // A 20-day high is not enough: the 55-day high must break.
    const shortRun = flat(60, T0 - 61 * 86_400);
    shortRun[20] = bar(shortRun[20].time, 2000, 2030, 1995, 2000);
    shortRun.push(bar(T0 - 86_400, 2000, 2022, 1999, 2020));
    expect(turtle(shortRun, T0 + 1)).toHaveLength(0);
  });

  it("moves a Turtle stop only toward the trade, to the 20-day low", async () => {
    const { channelStop } = await import("@/lib/plan-manage");
    const { channelLevel } = await import("@/lib/strategies/desk-plans");
    const d1 = flat(25, T0 - 25 * 86_400);
    const level = channelLevel(1, d1, T0, 20);
    expect(level).toBe(1995);
    const p = position({
      stop: 1980,
      manage: manageFor(
        { partialR: null, trailR: null, trailFromStart: false, exitBy: null, channel: 20 },
        1,
        2000,
        1980,
        1,
      ),
    });
    expect(channelStop(p, level)).toBe(1995);
    expect(channelStop({ ...p, stop: 1998 }, level)).toBeNull();
    expect(channelStop({ ...p, manage: { ...p.manage!, channel: null } }, level)).toBeNull();
  });

  it("backtests the Turtle with the channel exit closing it as a stop", async () => {
    const { planBacktest } = await import("@/lib/plan-backtest");
    // Flat, a long climb that breaks the 55-day high, then a slide back.
    const d1: Candle[] = [];
    for (let i = 0; i < 200; i++) {
      const c = i < 70 ? 2000 : i < 130 ? 2000 + (i - 70) * 5 : 2300 - (i - 130) * 5;
      d1.push(bar(T0 - (200 - i) * 86_400, c, c + 3, c - 3, c));
    }
    const res = await planBacktest(d1, "Turtle 55/20 breakout", DEFAULT_PLAN_RULES, costs);
    const long = res.trades.find((t) => t.side === 1)!;
    expect(long.reason).toBe("stop");
    // Out near the 20-day low once the slide starts, far above the 2N stop it began with.
    expect(long.exit).toBeGreaterThan(long.stop + 100);
    expect(long.pnl).toBeGreaterThan(0);
  });

  it("finds the NY opening range break after 10 AM and before noon, out by the NY close", async () => {
    const { nyOpenRange } = await import("@/lib/strategies/desk-plans");
    // T0 is a Monday in EST: 9:30 AM New York is 14:30 UTC.
    const open = T0 + 14.5 * 3600;
    const m15: Candle[] = [];
    for (let t = open - 3600; t < open + 4 * 3600; t += 900) {
      if (t < open + 1800) m15.push(bar(t, 2005, 2010, 2000, 2005));
      else if (t === open + 2700) m15.push(bar(t, 2008, 2013, 2007, 2012));
      else m15.push(bar(t, 2005, 2008, 2002, 2005));
    }
    const s = nyOpenRange(m15, open + 6 * 3600);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ direction: "long", entry: 2012, stop: 2000, target: 2036, time: open + 2700 });
    expect(s[0].spec.exitBy).toBe((T0 + 22 * 3600) * 1000);
  });

  it("trades the day after an NR7 on its first 1H close outside, and the runner never sees either", async () => {
    const { nr7, planSetups } = await import("@/lib/strategies/desk-plans");
    const h1: Candle[] = [];
    for (let d = 0; d < 9; d++)
      for (let h = 0; h < 24; h++) {
        const t = T0 + d * 86_400 + h * 3600;
        // Days 0-6: ranges narrowing from 40 to 4 (day 6 is the NR7); day 7 breaks above it at 10:00 UTC.
        const half = d < 7 ? (h === 12 ? 20 - d * 3 : 1) : 1;
        const c = d === 7 && h >= 10 ? 2010 : 2000;
        h1.push(bar(t, c, c + half, c - half, c));
      }
    const s = nr7(h1, T0 + 9 * 86_400);
    expect(s[0]).toMatchObject({ strategy: "NR7 breakout", direction: "long", time: T0 + 7 * 86_400 + 10 * 3600 });
    expect(s[0].stop).toBe(1998);
    const all = planSetups({ m15: h1, h1, h4: [], d1: [] }, T0 + 9 * 86_400, DEFAULT_PLAN_RULES).setups;
    expect(all.some((x) => x.strategy === "NR7 breakout" || x.strategy === "NY opening range breakout")).toBe(false);
  });
});
