import { describe, expect, it } from "vitest";
import type { ClosedTrade } from "@/lib/desk";
import { reviewWeeks, weekReview } from "@/lib/week-review";
import { istWeekStart } from "@/lib/weekly";

const DAY = 864e5;
// Monday 28 Dec 2026, 00:00 IST.
const WEEK = Date.UTC(2026, 11, 27, 18, 30);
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

describe("weekly review", () => {
  const closed = [
    trade(300, WEEK - DAY), // the Sunday before: sets the opening balance
    trade(500, WEEK + 10 * 36e5), // Mon
    trade(-250, WEEK + DAY + 36e5, { origin: "manual", strategy: undefined }), // Tue
    trade(-500, WEEK + 4 * DAY), // Fri
    trade(1000, WEEK + 7 * DAY + 36e5), // next Monday
  ];

  it("counts the trades closed Monday to Sunday IST, from the balance at the week's start", () => {
    const w = weekReview(closed, 50_000, WEEK);
    expect(istWeekStart(WEEK + 3 * DAY)).toBe(WEEK);
    expect(w).toMatchObject({ trades: 3, won: 1, pnl: -250, startBalance: 50_300, endBalance: 50_050 });
    // R against a $10 stop on 0.5 lot ($500 a R): +1, −0.5, −1.
    expect(w.r).toBeCloseTo(-0.5);
    expect(w.curve.map((p) => p.balance)).toEqual([50_300, 50_800, 50_550, 50_050]);
    expect(w.byDay.map((d) => d.pnl)).toEqual([500, -250, 0, 0, -500, 0, 0]);
    expect(w.byGroup.map((g) => [g.name, g.trades, g.pnl])).toEqual([
      ["Judas swing", 2, 0],
      ["Manual trades", 1, -250],
    ]);
    expect(w.best.map((t) => t.pnl)).toEqual([500]);
    expect(w.worst.map((t) => t.pnl)).toEqual([-500, -250]);
  });

  it("lists every week from the first trade's to this one, newest first", () => {
    const weeks = reviewWeeks(closed, WEEK + 9 * DAY);
    expect(weeks).toEqual([WEEK + 7 * DAY, WEEK, WEEK - 7 * DAY]);
    expect(reviewWeeks([], WEEK + DAY)).toEqual([WEEK]);
  });
});
