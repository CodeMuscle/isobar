import { describe, expect, it } from "vitest";
import {
  dayMarksFor,
  DEFAULT_GUARD,
  DEFAULT_GUARD_STATE,
  DEFAULT_SETTINGS,
  guardChecks,
  priceAtDayStart,
  summarize,
} from "@/lib/account";
import type { Position } from "@/lib/desk";
import { istDayStart } from "@/lib/time";

// Monday 28 Dec 2026, 10:00 IST.
const NOW = Date.UTC(2026, 11, 28, 4, 30);
const DAY = istDayStart(NOW);
const fmt = (v: number) => v.toFixed(2);
// 0.5 lot long from 3,600, opened last Wednesday: down $1,600 at 3,568.
const carried: Position = {
  id: "old",
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 3600,
  stop: 3500,
  target: 3700,
  openedAt: DAY - 5 * 86_400_000,
};
const dayLoss = (price: number, gs = DEFAULT_GUARD_STATE, open = [carried]) => {
  const s = summarize({ open, closed: [] }, DEFAULT_SETTINGS, { XAUUSD: price }, NOW, gs);
  return { s, check: guardChecks(s, DEFAULT_GUARD, gs, null, [], NOW, fmt).find((c) => c.id === "dayloss")! };
};

describe("daily loss limit, measured from the start of the IST day", () => {
  it("does not lock on a carried-over trade that has not moved today", () => {
    const marks = dayMarksFor([carried], DAY, { XAUUSD: 3568 }, [], null);
    expect(marks).toEqual({ day: DAY, marks: { old: 3568 } });
    const { s, check } = dayLoss(3568, { ...DEFAULT_GUARD_STATE, dayMarks: marks });
    expect(s.floating).toBeCloseTo(-1600, 6);
    expect(s.floatingToday).toBeCloseTo(0, 6);
    expect(check.ok).toBe(true);
    expect(check.detail).toMatch(/Since the IST day began/);
  });

  it("still locks when that trade loses another 2% today", () => {
    const gs = { ...DEFAULT_GUARD_STATE, dayMarks: { day: DAY, marks: { old: 3568 } } };
    // 2% of the 50,000 day-start balance is $1,000: 20 dollars of gold on 0.5 lot.
    expect(dayLoss(3549, gs).check.ok).toBe(true);
    expect(dayLoss(3547, gs).check.ok).toBe(false);
  });

  it("counts the whole result without a mark yet, and yesterday's marks don't carry over", () => {
    expect(dayLoss(3568).check.ok).toBe(false);
    const stale = { ...DEFAULT_GUARD_STATE, dayMarks: { day: DAY - 86_400_000, marks: { old: 3568 } } };
    expect(dayLoss(3568, stale).check.ok).toBe(false);
  });

  it("counts a trade opened today from its entry", () => {
    const fresh = { ...carried, id: "new", openedAt: DAY + 3600_000 };
    expect(dayMarksFor([fresh], DAY, { XAUUSD: 3568 }, [], null).marks).toEqual({});
    expect(dayLoss(3568, DEFAULT_GUARD_STATE, [fresh]).s.floatingToday).toBeCloseTo(-1600, 6);
  });

  it("marks gold at the last 5M close before the day began, and keeps a mark once set", () => {
    const bar = (ms: number, close: number) => ({ time: ms / 1000, open: close, high: close, low: close, close });
    const c5 = [bar(DAY - 600_000, 3570), bar(DAY - 300_000, 3571), bar(DAY, 3590)];
    expect(priceAtDayStart(c5, DAY)).toBe(3571);
    expect(dayMarksFor([carried], DAY, { XAUUSD: 3590 }, c5, null).marks.old).toBe(3571);
    expect(dayMarksFor([carried], DAY, { XAUUSD: 3590 }, c5, { day: DAY, marks: { old: 3580 } }).marks.old).toBe(3580);
  });
});
