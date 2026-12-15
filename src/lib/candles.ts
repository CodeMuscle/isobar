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

/** Bars sorted by time, one per time (the later copy wins), with any bar that has a missing price dropped. */
export function cleanCandles(c: Candle[]): Candle[] {
  const ok = (k: Candle) => [k.time, k.open, k.high, k.low, k.close].every(Number.isFinite);
  let sorted = true;
  for (let i = 1; i < c.length && sorted; i++) if (!(c[i].time > c[i - 1].time)) sorted = false;
  if (sorted && c.every(ok)) return c;
  const byTime = new Map<number, Candle>();
  for (const k of c) if (ok(k)) byTime.set(k.time, k);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** What a chart drew last: its key (symbol, timeframe, indicators), bar count and first and last bar times. */
export interface Drawn {
  key: string;
  len: number;
  first: number | null;
  last: number | null;
}
export const NOTHING_DRAWN: Drawn = { key: "", len: 0, first: null, last: null };
export const drawnOf = (key: string, c: Candle[]): Drawn => ({
  key,
  len: c.length,
  first: c.length ? c[0].time : null,
  last: c.length ? c[c.length - 1].time : null,
});

/**
 * Whether a chart can move just its last bar ("update") or must redraw every bar ("full").
 * The chart library throws if a bar is updated with an earlier time than the last one it holds, which
 * happens when a history reload ends a bar or two before what live ticks already drew. Anything but a
 * tick on the same bar or one new bar after it gets a full redraw.
 */
export function feedMode(prev: Drawn, key: string, c: Candle[]): "full" | "update" {
  if (prev.key !== key || !c.length || prev.last === null || c[0].time !== prev.first) return "full";
  const last = c[c.length - 1].time;
  if (c.length === prev.len && last === prev.last) return "update";
  if (c.length === prev.len + 1 && last > prev.last && c[c.length - 2].time === prev.last) return "update";
  return "full";
}
