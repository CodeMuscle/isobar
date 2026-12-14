import type { Candle, Timeframe } from "../types";
import { nyClock } from "./clock";

export interface RangeBar extends Candle {
  /** Index of the first and last chart bar inside this higher-timeframe bar. */
  from: number;
  to: number;
}

/** The higher timeframe CRT reads ranges from, for each chart timeframe. */
export const CRT_TF: Record<Timeframe, { label: string; seconds: number | "nyday" }> = {
  "1m": { label: "1H", seconds: 3600 },
  "5m": { label: "4H", seconds: 4 * 3600 },
  "15m": { label: "4H", seconds: 4 * 3600 },
  "1h": { label: "Daily", seconds: "nyday" },
};

/**
 * Groups chart bars into higher-timeframe bars. Hours are UTC-aligned; days run from 5 PM
 * New York, the forex and CFD daily close. The last bar may still be forming.
 */
export function aggregate(c: Candle[], size: number | "nyday"): RangeBar[] {
  const key = (t: number) => (size === "nyday" ? nyClock(t + 7 * 3600).day : Math.floor(t / size));
  const out: RangeBar[] = [];
  let k = NaN;
  for (let i = 0; i < c.length; i++) {
    const b = c[i];
    const kk = key(b.time);
    const last = out[out.length - 1];
    if (kk !== k || !last) {
      out.push({ ...b, from: i, to: i });
      k = kk;
    } else {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.to = i;
    }
  }
  return out;
}

export interface CrtSignal {
  dir: "long" | "short";
  /** The higher-timeframe candle whose range is traded (the "CRT range"). */
  range: RangeBar;
  /** The candle that swept one end of the range. */
  sweep: RangeBar;
  /** True once the sweep candle has closed back inside the range. */
  confirmed: boolean;
  /** Chart-bar index where the sweep made its extreme. */
  extremeIndex: number;
  entry: number;
  stop: number;
  target: number;
  midpoint: number;
}

/**
 * Candle Range Theory: a higher-timeframe candle sets a range. When the next candle trades
 * beyond one end (taking the liquidity there) and closes back inside, price tends to run to
 * the other end. Short after a sweep of the high, long after a sweep of the low; the stop
 * goes beyond the sweep's extreme, the target is the opposite end, the 50% level is the
 * first objective. Signals whose target was reached or whose extreme was exceeded are dropped.
 */
export function crtSignals(c: Candle[], bars: RangeBar[]): CrtSignal[] {
  const out: CrtSignal[] = [];
  const last = c[c.length - 1];
  if (!last || bars.length < 2) return out;
  // The forming bar (watch) and the last closed one (confirmed).
  for (let k = bars.length - 1; k >= Math.max(1, bars.length - 2); k--) {
    const range = bars[k - 1];
    const sweep = bars[k];
    const confirmed = k < bars.length - 1;
    const close = sweep.close;
    const inside = close < range.high && close > range.low;
    if (!inside) continue;
    const after = c.slice(sweep.to + 1);
    const midpoint = (range.high + range.low) / 2;
    if (sweep.high > range.high && !(sweep.low < range.low)) {
      const hit = after.some((b) => b.low <= range.low);
      const broken = after.some((b) => b.high > sweep.high);
      if (!hit && !broken && last.close < sweep.high)
        out.push({
          dir: "short",
          range,
          sweep,
          confirmed,
          extremeIndex: indexOf(c, sweep, "high"),
          entry: last.close,
          stop: sweep.high,
          target: range.low,
          midpoint,
        });
    }
    if (sweep.low < range.low && !(sweep.high > range.high)) {
      const hit = after.some((b) => b.high >= range.high);
      const broken = after.some((b) => b.low < sweep.low);
      if (!hit && !broken && last.close > sweep.low)
        out.push({
          dir: "long",
          range,
          sweep,
          confirmed,
          extremeIndex: indexOf(c, sweep, "low"),
          entry: last.close,
          stop: sweep.low,
          target: range.high,
          midpoint,
        });
    }
  }
  return out;
}

function indexOf(c: Candle[], bar: RangeBar, side: "high" | "low") {
  for (let i = bar.from; i <= bar.to; i++) if (c[i][side] === bar[side]) return i;
  return bar.from;
}
