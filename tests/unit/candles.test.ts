import { describe, expect, it } from "vitest";
import { applyTick, cleanCandles, drawnOf, feedMode, NOTHING_DRAWN } from "@/lib/candles";

const bar = (time: number, c: number) => ({ time, open: c, high: c, low: c, close: c });

describe("applyTick", () => {
  it("updates the current bar", () => {
    const out = applyTick([bar(600, 10)], 12, 650_000, 60);
    expect(out).toEqual([{ time: 600, open: 10, high: 12, low: 10, close: 12 }]);
  });
  it("opens a new bar in a later bucket", () => {
    const out = applyTick([bar(600, 10)], 9, 725_000, 60);
    expect(out.at(-1)).toEqual({ time: 720, open: 9, high: 9, low: 9, close: 9 });
    expect(out).toHaveLength(2);
  });
  it("ignores ticks older than the last bar", () => {
    const input = [bar(600, 10)];
    expect(applyTick(input, 5, 500_000, 60)).toBe(input);
  });
  it("does not mutate input and caps length", () => {
    const input = [bar(0, 1), bar(60, 1)];
    const out = applyTick(input, 2, 125_000, 60, 2);
    expect(input).toHaveLength(2);
    expect(out.map((b) => b.time)).toEqual([60, 120]);
  });
});

import { joinUrl } from "@/lib/url";
describe("joinUrl", () => {
  it("keeps a base path", () => {
    expect(String(joinUrl("http://h/td", "/price"))).toBe("http://h/td/price");
    expect(String(joinUrl("https://api.twelvedata.com", "/price"))).toBe("https://api.twelvedata.com/price");
  });
});

describe("feeding a chart safely", () => {
  const bar = (time: number, close = 1) => ({ time, open: close, high: close, low: close, close });
  const bars = (...times: number[]) => times.map((t) => bar(t));

  it("sorts bars, keeps one per time and drops bars with a missing price", () => {
    const c = [bar(120, 2), bar(60), bar(120, 3), { ...bar(180), close: NaN }, bar(240)];
    expect(cleanCandles(c)).toEqual([bar(60), bar(120, 3), bar(240)]);
    const ok = bars(60, 120);
    expect(cleanCandles(ok)).toBe(ok);
  });

  it("updates the last bar only for a tick on it or one new bar after it", () => {
    const prev = drawnOf("k", bars(60, 120, 180));
    expect(feedMode(prev, "k", bars(60, 120, 180))).toBe("update");
    expect(feedMode(prev, "k", bars(60, 120, 180, 240))).toBe("update");
  });

  it("redraws every bar when a history reload ends earlier than what is drawn", () => {
    // Ticks drew a 240 bar; the reload came back ending at 180 with the window shifted.
    const prev = drawnOf("k", bars(60, 120, 180, 240));
    expect(feedMode(prev, "k", bars(0, 60, 120, 180))).toBe("full");
    expect(feedMode(prev, "k", bars(60, 120, 180))).toBe("full");
    expect(feedMode(prev, "k", bars(120, 180, 240, 300))).toBe("full");
    expect(feedMode(prev, "other", bars(60, 120, 180, 240))).toBe("full");
    expect(feedMode(NOTHING_DRAWN, "k", bars(60))).toBe("full");
  });
});
