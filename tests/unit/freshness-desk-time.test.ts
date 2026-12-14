import { describe, expect, it } from "vitest";
import { bookedToday, pnl, progress, validateLevels } from "@/lib/desk";
import { effectiveState } from "@/lib/freshness";
import { formatIstDay, formatIstTime, istDayStart, splitDuration } from "@/lib/time";
import type { InstrumentSnapshot } from "@/lib/types";

const snap = (p: Partial<InstrumentSnapshot>): InstrumentSnapshot => ({
  id: "XAUUSD",
  price: 1,
  reference: 1,
  referenceLabel: "prev close",
  updatedAt: 1_000,
  marketOpen: true,
  state: "live",
  source: "test",
  staleAfterMs: 10_000,
  ...p,
});

describe("effectiveState", () => {
  it("is disconnected when the browser stream is down, whatever the server said", () => {
    expect(effectiveState(snap({}), false, 1_000)).toBe("disconnected");
  });
  it("downgrades old live prices to stale", () => {
    expect(effectiveState(snap({}), true, 5_000)).toBe("live");
    expect(effectiveState(snap({}), true, 20_000)).toBe("stale");
  });
  it("keeps closed markets closed", () => {
    expect(effectiveState(snap({ state: "closed" }), true, 1e12)).toBe("closed");
  });
});

describe("desk", () => {
  const long = { side: 1 as const, lots: 0.5, entry: 4158.2 };
  it("computes P&L with the lot multiplier", () => {
    expect(pnl(long, 4168.2, 100)).toBeCloseTo(500);
    expect(pnl({ ...long, side: -1 }, 4168.2, 100)).toBeCloseTo(-500);
  });
  it("measures progress from stop to target, for shorts too", () => {
    const p = {
      id: "x",
      symbol: "USTEC" as const,
      side: -1 as const,
      lots: 1,
      entry: 100,
      stop: 110,
      target: 80,
      openedAt: 0,
    };
    expect(progress(p, 95)).toBeCloseTo(50);
    expect(progress({ ...p, stop: null }, 95)).toBeNull();
  });
  it("validates stop and target sides", () => {
    expect(validateLevels(1, 100, 90, 120)).toBeNull();
    expect(validateLevels(1, 100, 110, null)).toMatch(/below/);
    expect(validateLevels(-1, 100, 110, 120)).toMatch(/Target/);
  });
  it("books only trades closed since IST midnight", () => {
    const now = Date.UTC(2026, 11, 14, 6, 0); // 11:30 IST
    const base = {
      id: "a",
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 1,
      entry: 1,
      stop: null,
      target: null,
      openedAt: 0,
      exit: 1,
    };
    const closed = [
      { ...base, pnl: 10, closedAt: Date.UTC(2026, 11, 13, 18, 31) }, // 00:01 IST today
      { ...base, pnl: 99, closedAt: Date.UTC(2026, 11, 13, 18, 29) }, // 23:59 IST yesterday
    ];
    expect(bookedToday(closed, now)).toBe(10);
  });
});

describe("IST formatting", () => {
  const t = Date.UTC(2026, 11, 14, 13, 30, 7); // 19:00:07 IST
  it("formats wall-clock IST", () => {
    expect(formatIstTime(t)).toBe("7:00 PM");
    expect(formatIstTime(t, true)).toBe("7:00:07 PM");
    expect(formatIstDay(t)).toBe("Mon 14 Dec");
    expect(istDayStart(t)).toBe(Date.UTC(2026, 11, 13, 18, 30));
  });
  it("splits durations", () => {
    expect(splitDuration(90_061_000)).toEqual({ days: 1, hours: 1, minutes: 1, seconds: 1 });
    expect(splitDuration(-5)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
  });
});
