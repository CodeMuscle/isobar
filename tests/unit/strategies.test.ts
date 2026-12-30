import { describe, expect, it } from "vitest";
import { hm, nyClock, nyTime } from "@/lib/strategies/clock";
import { aggregate, crtSignals } from "@/lib/strategies/crt";
import { atr, dailyTrend, dailyTrendLookup, ema, rsi } from "@/lib/strategies/indicators";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runStrategies, STRATEGY_NAMES } from "@/lib/strategies";
import { SCANNER_NAMES, SCANNER_PLANS } from "@/lib/strategies/catalog";
import { liquiditySweepMss, prevDayReversal, supplyDemand, zones4h } from "@/lib/strategies/gold-setups";
import { equalLevels, fvgs, orderBlocks, structure, sweeps, swings } from "@/lib/strategies/structure";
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

describe("inverse FVG", () => {
  const flat = Array.from({ length: 30 }, () => at(10));
  const gap: [number, number, number, number][] = [
    [10, 13, 10, 12.8],
    [12.8, 13.5, 11.5, 13.2], // bullish gap 10.5–11.5
    at(13),
    at(13),
    [13, 13.2, 10, 10.2], // closes below the gap: inverted, now resistance
    at(9.5),
    at(9.5),
    at(9.5),
  ];
  const retest: [number, number, number, number] = [9.6, 10.8, 9.5, 10.3];
  const ifvg = (rows: [number, number, number, number][]) => {
    const c = bars(rows);
    return {
      c,
      s: runStrategies({ candles: c, tf: "5m", decimals: 2 }).setups.find((x) => x.strategy === "Inverse FVG (IFVG)"),
    };
  };

  it("waits for a retest after the break, stamped at the break", () => {
    const { c, s } = ifvg([...flat, ...gap]);
    expect(s).toMatchObject({ status: "watch", direction: "short", time: c[34].time });
  });

  it("is active on a fresh retest, stamped at the retest so the runner and backtest can take it", () => {
    const { c, s } = ifvg([...flat, ...gap, retest]);
    expect(s).toMatchObject({ status: "active", direction: "short", time: c.at(-1)!.time, entry: 10.3 });
    expect(s!.stop!).toBeGreaterThan(11.5);
    // Taken within two candles of the retest, as the runner catches setups; three on, it's old news.
    expect(ifvg([...flat, ...gap, retest, at(10), at(10)]).s?.status).toBe("active");
    expect(ifvg([...flat, ...gap, retest, at(10), at(10), at(10)]).s?.status).toBe("watch");
  });

  it("is gone once price closes back above the gap", () => {
    expect(ifvg([...flat, ...gap, retest, [10.3, 12.2, 10.2, 12]]).s).toBeUndefined();
  });
});

describe("order blocks", () => {
  // Swing high at 11.5 (index 1); a down candle (index 3), then the close above the swing (index 4).
  const rows: [number, number, number, number][] = [
    at(10),
    [10, 11.5, 9.8, 11],
    at(10.5),
    [10.8, 10.9, 10, 10.1], // the last down candle: the block 10–10.9
    [10.2, 12.2, 10.1, 12], // breaks the swing high
    at(12),
    at(11.8),
  ];
  const ev = { i: 4, time: 0, kind: "BOS" as const, dir: "up" as const, level: 11.5, swingIndex: 1 };

  it("records the break and the first candle back into the block", () => {
    expect(orderBlocks(bars(rows), [ev])[0]).toMatchObject({
      i: 3,
      top: 10.9,
      bottom: 10,
      brokeAt: 4,
      mitigated: false,
    });
    const tapped = orderBlocks(bars([...rows, [11.5, 11.6, 10.7, 11.2], [11.2, 11.3, 10.5, 11]]), [ev])[0];
    expect(tapped).toMatchObject({ mitigated: true, tappedAt: 7 });
    // A close through the far side breaks the block.
    expect(orderBlocks(bars([...rows, [11.5, 11.6, 9.5, 9.8]]), [ev])).toEqual([]);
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

describe("gold playbook setups", () => {
  type Row = [number, number, number, number];
  /** Splits each higher timeframe bar into `n` chart bars whose aggregate keeps its open, high, low and close. */
  const split = (rows: Row[], start: number, size: number, n: number): Candle[] =>
    rows.flatMap(([o, h, l, c], i) => {
      const path = c >= o ? [o, l, h, c] : [o, h, l, c];
      const pts = n === 3 ? path : [path[0], path[1], (path[1] + path[2]) / 2, path[2], path[3]];
      return Array.from({ length: n }, (_, k) => ({
        time: start + i * size + k * (size / n),
        open: pts[k],
        close: pts[k + 1],
        high: Math.max(pts[k], pts[k + 1]),
        low: Math.min(pts[k], pts[k + 1]),
      }));
    });
  const start = Date.UTC(2026, 11, 14, 4) / 1000; // 4H aligned, 11 PM New York

  /** 15M bars drifting around 2000, then a bar that wicks under the recent low and closes back above. */
  const sweepSeries = (rally: number) => {
    const rows: Row[] = Array.from({ length: 30 }, (_, i) => {
      const x = 2000 + 6 * Math.sin(i / 2.2) - i * 0.2;
      return [x - 0.5, x + 1, x - 1, x];
    });
    const low = Math.min(...rows.slice(-12).map((r) => r[2]));
    const last = rows[rows.length - 1][3];
    rows.push([last, last + 0.5, low - 3, last + 1]);
    const c = split(rows, start, 900, 3);
    let p = c[c.length - 1].close;
    for (let k = 0; k < rally; k++) {
      const o = p;
      p += 2.5;
      c.push({ time: c[c.length - 1].time + 300, open: o, high: p, low: o - 0.3, close: p });
    }
    return { c, low };
  };

  it("Liquidity Sweep + MSS: a 15M sweep and a fresh 5M shift is an active long at 1:3", () => {
    const { c, low } = sweepSeries(3);
    const s = liquiditySweepMss(c, "5m")[0];
    expect(s).toMatchObject({ key: "mss", direction: "long", status: "active" });
    expect(s.stop).toBeLessThan(low - 3);
    expect((s.target! - s.entry!) / (s.entry! - s.stop)).toBeCloseTo(3);
    const r = runStrategies({ candles: c, tf: "5m", decimals: 2 });
    expect(r.setups.find((x) => x.strategy === "Liquidity Sweep + MSS")?.rr).toBeCloseTo(3);
  });

  it("Liquidity Sweep + MSS: an old shift is only a watch, and a 15M chart waits for the 5M entry", () => {
    expect(liquiditySweepMss(sweepSeries(12).c, "5m")[0]?.status).toBe("watch");
    const { c } = sweepSeries(0);
    const c15 = aggregate(c, 900).map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
    const s = liquiditySweepMss(c15, "15m")[0];
    expect(s).toMatchObject({ status: "watch", entry: null, target: null });
  });

  it("Previous Day High/Low Reversal: a 15M rejection of PDH and a 5M break is an active short at 1:2 to 1:4", () => {
    const rows: Row[] = Array.from({ length: 20 }, (_, i) => {
      const x = 2035 + i * 0.6;
      return [x - 0.4, x + 0.8, x - 0.8, x];
    });
    rows.push([2047, 2053, 2045.5, 2046]);
    const c = split(rows, start, 900, 3);
    let p = c[c.length - 1].close;
    for (let k = 0; k < 3; k++) {
      const o = p;
      p -= 1.5;
      c.push({ time: c[c.length - 1].time + 300, open: o, high: o + 0.2, low: p, close: p });
    }
    const s = prevDayReversal(c, "5m", { high: 2050, low: 2000 })[0];
    expect(s).toMatchObject({ key: "pdhl", direction: "short", status: "active" });
    expect(s.stop).toBeGreaterThan(2053);
    const r = (s.entry! - s.target!) / (s.stop - s.entry!);
    expect(r).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(r).toBeLessThanOrEqual(4 + 1e-9);
    expect(prevDayReversal(c, "5m", null)).toEqual([]);
  });

  it("Supply and Demand: a 4H demand zone and a 1H rejection inside it is an active long", () => {
    const rows: Row[] = [];
    for (let i = 0; i < 22; i++) {
      const x = 2000 + (i % 2 ? 1.5 : -1.5);
      rows.push([x, x + 2, x - 2, x + (i % 2 ? -0.5 : 0.5)]);
    }
    rows.push([2001, 2003, 1998, 2000]); // base
    rows.push([2000, 2016, 1999.5, 2015]); // impulse up
    for (const x of [2020, 2026, 2030, 2026, 2021, 2016, 2011, 2007]) rows.push([x - 2, x + 1.5, x - 3, x]);
    const c = split(rows, start, 14400, 4);
    let p = c[c.length - 1].close;
    for (const step of [-1.5, -1.5, -1]) {
      const o = p;
      p += step;
      c.push({ time: c[c.length - 1].time + 3600, open: o, high: o + 0.3, low: p - 0.3, close: p });
    }
    c.push({ time: c[c.length - 1].time + 3600, open: p, high: p + 0.5, low: 2000.5, close: 2003.5 });
    const z = zones4h(
      aggregate(c, 14400).map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
    );
    expect(z.some((x) => x.kind === "demand" && x.proximal === 2001 && x.distal === 1998)).toBe(true);
    const s = supplyDemand(c, "1h").find((x) => x.direction === "long");
    expect(s).toMatchObject({ key: "snd", status: "active" });
    expect(s!.stop).toBeLessThan(1998);
    const r = (s!.target! - s!.entry!) / (s!.entry! - s!.stop);
    expect(r).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(r).toBeLessThanOrEqual(4 + 1e-9);
  });

  it("Supply and Demand needs enough 4H history", () => {
    expect(
      supplyDemand(
        bars(
          Array.from({ length: 50 }, () => at(2000)),
          start,
          3600,
        ),
        "1h",
      ),
    ).toEqual([]);
  });

  it("lists the three setups for pickers and analytics", () => {
    for (const n of ["Liquidity Sweep + MSS", "Previous Day High/Low Reversal", "Supply and Demand"])
      expect(STRATEGY_NAMES).toContain(n);
  });

  it("names and describes every strategy the runner trades: 15 scanner, 3 playbook, 4 desk plans", () => {
    const src = readFileSync(fileURLToPath(new URL("../../src/lib/strategies/index.ts", import.meta.url)), "utf8");
    const emitted = [...new Set([...src.matchAll(/strategy: "([^"]+)"/g)].map((m) => m[1]))].sort();
    expect([...SCANNER_NAMES].sort()).toEqual(emitted);
    expect(STRATEGY_NAMES).toHaveLength(22);
    expect(new Set(STRATEGY_NAMES).size).toBe(22);
    for (const n of SCANNER_NAMES) expect(SCANNER_PLANS[n]).toMatch(/· 5M/);
  });
});

describe("daily trend and London breakout", () => {
  const DAY = 86_400;
  const k = (time: number, close: number): Candle => ({ time, open: close, high: close + 1, low: close - 1, close });

  it("reads the trend from days that have closed, against the 50-day EMA", () => {
    const t0 = Date.UTC(2026, 0, 1) / 1000;
    const rising = Array.from({ length: 80 }, (_, i) => k(t0 + i * DAY, 2000 + i * 5));
    const now = t0 + 80 * DAY;
    expect(dailyTrend(rising, now)).toBe("up");
    expect(
      dailyTrend(
        rising.map((b, i) => ({ ...b, close: 3000 - i * 5 })),
        now,
      ),
    ).toBe("down");
    // Too few days to know.
    expect(dailyTrend(rising.slice(0, 40), now)).toBeNull();
    // Today's bar, still open, is left out: a crash in it doesn't flip the trend yet.
    const crash = [...rising, k(now, 1000)];
    expect(dailyTrend(crash, now + 3600)).toBe("up");
    expect(dailyTrend(crash, now + DAY)).toBe("down");
  });

  it("gives a backtest the trend from the days before each bar, never the bar's own day", () => {
    const t0 = Date.UTC(2026, 0, 1) / 1000;
    // 15M bars: 80 rising days, then one day that falls hard.
    const bars: Candle[] = [];
    for (let d = 0; d < 81; d++)
      for (let q = 0; q < 96; q++) bars.push(k(t0 + d * DAY + q * 900, d < 80 ? 2000 + d * 5 : 1000));
    const at = dailyTrendLookup(bars);
    expect(at(t0 + 80 * DAY + 3600)).toBe("up"); // the falling day itself can't see its own closes
    expect(at(t0 + 81 * DAY + 3600)).toBe("down");
    expect(at(t0 + 20 * DAY)).toBeNull();
  });

  it("trades a London breakout only with the daily trend", () => {
    // Monday 14 Dec 2026: the Asian range 8 PM to midnight New York, then a break above it at 3 AM New York.
    const day = Math.floor(Date.UTC(2026, 11, 14, 12) / 1000 / DAY);
    const start = nyTime(day - 1, hm(12));
    const c: Candle[] = [];
    for (let t = start; t <= nyTime(day, hm(3)); t += 900) {
      const asia = t < nyTime(day, 0);
      const close = asia ? 2005 : t >= nyTime(day, hm(2, 30)) ? 2015 : 2006;
      c.push({ time: t, open: close, high: asia ? 2010 : close + 0.5, low: asia ? 2000 : close - 0.5, close });
    }
    const london = (dailyTrend?: "up" | "down" | null) =>
      runStrategies({ candles: c, tf: "15m", decimals: 2, dailyTrend }).setups.find(
        (s) => s.strategy === "London breakout",
      );
    expect(london("up")).toMatchObject({ direction: "long", status: "active", entry: 2015, stop: 2005 });
    expect(london("up")!.confirmations).toContain("With the daily trend (last close above the 50-day EMA)");
    expect(london("down")).toMatchObject({ status: "watch", entry: null });
    expect(london("down")!.confirmations).toContain("Against the daily trend: not traded");
    expect(london(null)).toMatchObject({ status: "watch", entry: null });
    expect(london(undefined)!.confirmations).toContain("Daily trend unknown: not traded");
  });
});
