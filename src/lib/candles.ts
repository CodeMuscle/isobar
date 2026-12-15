import type { Candle } from "./types";

/**
 * Folds a live price into a candle series: updates the current bar or opens a new one
 * when the tick falls in a later bucket. Returns a new array; never mutates input.
 */
export function applyTick(
  candles: Candle[],
  price: number,
  tickMs: number,
  tfSeconds: number,
  maxBars = 500,
): Candle[] {
  const bucket = Math.floor(tickMs / 1000 / tfSeconds) * tfSeconds;
  const last = candles[candles.length - 1];
  if (!last) return [{ time: bucket, open: price, high: price, low: price, close: price }];
  if (bucket < last.time) return candles; // late tick for an older bar: ignore
  if (bucket === last.time) {
    const next = candles.slice();
    next[next.length - 1] = {
      ...last,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
    };
    return next;
  }
  const next = [...candles, { time: bucket, open: price, high: price, low: price, close: price }];
  return next.length > maxBars ? next.slice(next.length - maxBars) : next;
}

/** Groups bars into larger buckets aligned to UTC (4h buckets start at 00, 04, 08 … UTC). */
export function fold(c: Candle[], seconds: number): Candle[] {
  const out: Candle[] = [];
  for (const b of c) {
    const t = Math.floor(b.time / seconds) * seconds;
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
    } else out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out;
}
