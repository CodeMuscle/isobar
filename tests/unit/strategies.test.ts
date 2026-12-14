import { describe, expect, it } from "vitest";
import { nyClock, nyTime } from "@/lib/strategies/clock";
import { aggregate, crtSignals } from "@/lib/strategies/crt";
import { atr, ema, rsi } from "@/lib/strategies/indicators";
import { runStrategies } from "@/lib/strategies";
import { equalLevels, fvgs, structure, sweeps, swings } from "@/lib/strategies/structure";
import type { Candle } from "@/lib/types";

/** Bars from [open, high, low, close] tuples, one per `step` seconds. */
const bars = (rows: [number, number, number, number][], start = Date.UTC(2026, 11, 14, 14) / 1000, step = 300) =>
  rows.map(([open, high, low, close], i) => ({ time: start + i * step, open, high, low, close }));

/** A bar closing at `c` with a small body. */
const at = (c: number, wick = 0.5): [number, number, number, number] => [c - 0.2, c + wick, c - wick, c];

describe("indicators", () => {
  it("ema seeds with the simple average", () => {
    const e = ema([1, 2, 3, 4, 5], 3);
    expect(e[1]).toBeNaN();
    expect(e[2]).toBe(2);
    expect(e[3]).toBeCloseTo(3);
  });
  it("rsi is 100 on a straight climb and atr matches a constant range", () => {
    const up = Array.from({ length: 30 }, (_, i) => i);
    expect(rsi(up, 14).at(-1)).toBeCloseTo(100);
    const flat = bars(Array.from({ length: 20 }, () => [10, 11, 9, 10] as [number, number, number, number]));
    expect(atr(flat, 14).at(-1)).toBeCloseTo(2);
  });
});

describe("market structure", () => {
  const rows = [at(10), at(11), at(13), at(11), at(10), at(9), at(8), at(10), at(12), at(14), at(13), at(12)];
  const c = bars(rows);
  const sw = swings(c, 2);

  it("finds fractal swings", () => {
    expect(sw.filter((s) => s.kind === "high").map((s) => s.i)).toEqual([2, 9]);
    expect(sw.filter((s) => s.kind === "low").map((s) => s.i)).toEqual([6]);
  });

  it("calls the first break a BOS, with the broken level", () => {
    const { events, trend } = structure(c, sw, 2);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "BOS", dir: "up", level: 13.5, i: 9 });
    expect(trend).toBe("up");
  });

  it("calls a break against the trend a CHoCH", () => {
    const more = bars([...rows, at(11), at(10), at(9), at(7)]);
    const ev = structure(more, swings(more, 2), 2).events;
    expect(ev.at(-1)).toMatchObject({ kind: "CHoCH", dir: "down" });
  });
});

describe("fair value gaps", () => {
  it("detects a bullish gap and tracks fills and inversion", () => {
    const base: [number, number, number, number][] = [
      [10, 10.5, 9.5, 10],
      [10, 13, 10, 12.8], // displacement
      [12.8, 13.5, 11.5, 13.2], // low 11.5 > first high 10.5: gap 10.5–11.5
    ];
    expect(fvgs(bars(base))[0]).toMatchObject({ dir: "up", top: 11.5, bottom: 10.5, ce: 11, state: "open" });
    expect(fvgs(bars([...base, [13, 13.2, 11.2, 12]]))[0].state).toBe("tapped");
    expect(fvgs(bars([...base, [13, 13.2, 10.4, 11]]))[0].state).toBe("filled");
    expect(fvgs(bars([...base, [13, 13.2, 10, 10.2]]))[0].state).toBe("inverted");
  });
});

describe("liquidity", () => {
  it("records a sweep only when price closes back inside", () => {
    const c = bars([at(10), at(11), at(13), at(11), at(10), at(10.5), [12, 14, 11.8, 12.5]]);
    const s = sweeps(c, swings(c, 2), 2);
    expect(s).toEqual([expect.objectContaining({ dir: "down", level: 13.5, extreme: 14 })]);
  });

  it("finds equal highs that are still untaken", () => {
    const c = bars([at(10), at(12), at(15), at(12), at(11), at(12), at(15.05), at(12), at(11), at(11.5)]);
    expect(equalLevels(c, swings(c, 2), 0.2)).toEqual([{ kind: "high", price: 15.55, touches: 2 }]);
  });
});

describe("Candle Range Theory", () => {
  // Hourly ranges from 5-minute bars: hour 1 sets 100–110, hour 2 sweeps above 110 then closes back inside.
  const h1 = Array.from(
    { length: 12 },
    (_, i) => [105, i === 3 ? 110 : 106, i === 8 ? 100 : 104, 105] as [number, number, number, number],
  );
  const h2 = Array.from({ length: 12 }, (_, i) =>
    i === 2
      ? ([108, 112, 107, 109] as [number, number, number, number])
      : ([108, 109, 107, 108] as [number, number, number, number]),
  );
  const start = Date.UTC(2026, 11, 14, 14) / 1000;

  it("groups bars into higher-timeframe candles", () => {
    const agg = aggregate(bars([...h1, ...h2], start), 3600);
    expect(agg).toHaveLength(2);
    expect(agg[0]).toMatchObject({ high: 110, low: 100, from: 0, to: 11 });
  });

  it("signals a short after a sweep of the range high, targeting the range low", () => {
    const c = bars([...h1, ...h2, at(107)], start);
    const sig = crtSignals(c, aggregate(c, 3600));
    expect(sig).toEqual([
      expect.objectContaining({ dir: "short", confirmed: true, stop: 112, target: 100, midpoint: 105 }),
    ]);
  });

  it("is still forming while the sweeping candle is open", () => {
    const c = bars([...h1, ...h2.slice(0, 5)], start);
    expect(crtSignals(c, aggregate(c, 3600))[0]).toMatchObject({ dir: "short", confirmed: false });
  });

  it("drops the signal once the sweep extreme is exceeded", () => {
    const c = bars([...h1, ...h2, [108, 113, 107, 108]], start);
    // The 100–110 range's signal is gone; the new bar starts its own (forming) CRT off the next hour.
    const sig = crtSignals(c, aggregate(c, 3600));
    expect(sig.filter((x) => x.range.high === 110)).toEqual([]);
    expect(sig).toEqual([expect.objectContaining({ dir: "short", confirmed: false, stop: 113 })]);
  });
});

describe("New York clock", () => {
  it("handles daylight saving", () => {
    // 14 Dec 2026 15:00 UTC is 10:00 in New York (EST); 14 Jul 2026 14:00 UTC is 10:00 (EDT).
    expect(nyClock(Date.UTC(2026, 11, 14, 15) / 1000).minute).toBe(600);
    expect(nyClock(Date.UTC(2026, 6, 14, 14) / 1000).minute).toBe(600);
    const d = nyClock(Date.UTC(2026, 11, 14, 15) / 1000).day;
    expect(nyTime(d, 600)).toBe(Date.UTC(2026, 11, 14, 15) / 1000);
    expect(nyClock(Date.UTC(2026, 11, 14, 15) / 1000).weekday).toBe(1);
  });
});

describe("runStrategies", () => {
  it("needs enough history", () => {
    expect(runStrategies({ candles: bars([at(1)]), tf: "5m", decimals: 2 }).setups).toEqual([]);
  });

  it("produces well-formed setups on a trending series", () => {
    const c: Candle[] = bars(
      Array.from({ length: 200 }, (_, i) => {
        const x = 100 + i * 0.3 + Math.sin(i / 3) * 2;
        return [x - 0.3, x + 0.8, x - 0.8, x] as [number, number, number, number];
      }),
    );
    const r = runStrategies({ candles: c, tf: "5m", decimals: 2 });
    expect(r.context.trend).toBe("up");
    for (const s of r.setups) {
      if (s.entry !== null && s.stop !== null && s.target !== null && s.rr !== null) {
        expect(s.rr).toBeGreaterThan(0);
        if (s.direction === "long") expect(s.stop).toBeLessThan(s.target);
        else expect(s.stop).toBeGreaterThan(s.target);
      }
    }
    expect(new Set(r.setups.map((s) => s.id)).size).toBe(r.setups.length);
  });
});
