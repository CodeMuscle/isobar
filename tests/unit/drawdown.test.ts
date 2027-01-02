import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, scaledLots, summarize } from "@/lib/account";
import type { ClosedTrade } from "@/lib/desk";
import { drawdownView, restartPlan } from "@/lib/drawdown";
import { compactAccount } from "@/lib/server-runner";

const DAY = 864e5;
const T0 = Date.UTC(2026, 11, 1, 6, 30); // Tue 1 Dec, 12:00 IST
let n = 0;
const trade = (pnl: number, at: number, o: Partial<ClosedTrade> = {}): ClosedTrade => ({
  id: `t${n++}`,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4030,
  openedAt: at - 36e5,
  exit: 4000 + pnl / 50,
  pnl,
  closedAt: at,
  strategy: "Runner: Judas swing",
  origin: "strategy",
  ...o,
});

describe("drawdown breakdown", () => {
  // Up to $51,000, then down $5,000 over four days.
  const closed = [
    trade(1000, T0),
    trade(-1500, T0 + DAY),
    trade(-1000, T0 + DAY + 36e5, { strategy: "Runner: VWAP + EMA trend" }),
    trade(500, T0 + 2 * DAY),
    trade(-2000, T0 + 3 * DAY),
    trade(-500, T0 + 3 * DAY + 36e5, { origin: "manual", strategy: undefined }),
    trade(-500, T0 + 4 * DAY),
  ];

  it("counts the trades since the high, by strategy and day, with the worst trades and losing run", () => {
    const v = drawdownView(closed, DEFAULT_SETTINGS, null, T0 + 5 * DAY);
    expect(v.peakAt).toBe(T0);
    expect(v.peakBalance).toBe(51_000);
    expect(v.trades).toBe(6);
    expect(v.won).toBe(1);
    expect(v.closedPnl).toBe(-5000);
    expect(v.byStrategy.map((g) => [g.name, g.trades, g.pnl])).toEqual([
      ["Judas swing", 4, -3500],
      ["VWAP + EMA trend", 1, -1000],
      ["Manual trades", 1, -500],
    ]);
    // Its net loss against all the losses ($5,500): its one win offsets $500 of its own.
    expect(v.byStrategy[0].share).toBeCloseTo(3500 / 5500);
    expect(v.byDay.map((d) => d.pnl)).toEqual([-2500, 500, -2500, -500]);
    expect(v.worst[0]).toMatchObject({ pnl: -2000, name: "Judas swing" });
    expect(v.streak).toMatchObject({ length: 3, pnl: -3000 });
  });

  it("suggests half size and switching off the bot strategy behind most of the losses", () => {
    const v = drawdownView(closed, DEFAULT_SETTINGS, null, T0 + 5 * DAY);
    expect(restartPlan(v, undefined, [])).toEqual({ freshHigh: true, halfSize: true, switchOff: ["Judas swing"] });
    // Already at half size and already off: nothing more to suggest there.
    expect(restartPlan(v, 0.5, ["Judas swing"])).toEqual({ freshHigh: true, halfSize: false, switchOff: [] });
  });

  it("measures from the owner's fresh high, in the account and the copy the server gets", () => {
    const at = T0 + 4 * DAY + 60_000;
    const gs = { peakFrom: { at, equity: 46_000 } };
    expect(drawdownView(closed, DEFAULT_SETTINGS, gs, at + DAY).trades).toBe(0);
    const desk = { open: [], closed: [...closed, trade(-400, at + 36e5)] };
    const full = { ...DEFAULT_SETTINGS };
    const guardState = {
      paused: false,
      stopped: false,
      lock: null,
      dayHigh: null,
      peak: 46_000,
      dayMarks: null,
      resetAt: at,
      peakFrom: gs.peakFrom,
    };
    expect(summarize(desk, full, {}, at + DAY, guardState).peakEquity).toBe(46_000);
    expect(summarize(desk, full, {}, at + DAY, { ...guardState, peakFrom: null, peak: null }).peakEquity).toBe(51_000);
    // Trades older than the fresh high don't set the compact copy's peak.
    expect(compactAccount(desk, 50_000, undefined, at + 30 * DAY, { at }).peak).toBe(0);
    // Without it, the latest 50 trades travel whole, so the older part's peak is the start.
    expect(compactAccount(desk, 50_000, undefined, at + 30 * DAY).peak).toBe(50_000);
  });

  it("scales lots by the size factor, never under 0.01", () => {
    expect(scaledLots(0.5, undefined)).toBe(0.5);
    expect(scaledLots(0.5, 0.5)).toBe(0.25);
    expect(scaledLots(0.01, 0.5)).toBe(0.01);
  });
});
