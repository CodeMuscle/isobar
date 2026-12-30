import type { Candle } from "../types";

export function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = NaN;
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      out.push(NaN);
      continue;
    }
    if (Number.isNaN(prev)) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += values[j];
      prev = sum / period;
    } else prev = values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function sma(values: number[], period: number): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    out.push(i >= period - 1 ? sum / period : NaN);
  }
  return out;
}

/** Wilder's average true range. */
export function atr(c: Candle[], period = 14): number[] {
  const tr = c.map((k, i) =>
    i === 0
      ? k.high - k.low
      : Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close)),
  );
  const out: number[] = [];
  let prev = NaN;
  for (let i = 0; i < tr.length; i++) {
    if (i < period - 1) out.push(NaN);
    else if (i === period - 1) {
      prev = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
      out.push(prev);
    } else {
      prev = (prev * (period - 1) + tr[i]) / period;
      out.push(prev);
    }
  }
  return out;
}

/** Wilder's RSI. */
export function rsi(values: number[], period = 14): number[] {
  const out: number[] = [NaN];
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = Math.max(0, d);
    const l = Math.max(0, -d);
    if (i <= period) {
      gain += g / period;
      loss += l / period;
      out.push(i === period ? 100 - 100 / (1 + gain / (loss || 1e-12)) : NaN);
    } else {
      gain = (gain * (period - 1) + g) / period;
      loss = (loss * (period - 1) + l) / period;
      out.push(100 - 100 / (1 + gain / (loss || 1e-12)));
    }
  }
  return out;
}

export function bollinger(values: number[], period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper: number[] = [];
  const lower: number[] = [];
  const width: number[] = [];
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      upper.push(NaN);
      lower.push(NaN);
      width.push(NaN);
      continue;
    }
    let v = 0;
    for (let j = i - period + 1; j <= i; j++) v += (values[j] - mid[i]) ** 2;
    const sd = Math.sqrt(v / period);
    upper.push(mid[i] + mult * sd);
    lower.push(mid[i] - mult * sd);
    width.push((2 * mult * sd) / mid[i]);
  }
  return { mid, upper, lower, width };
}

/** Value at quantile q (0..1) of the finite numbers in `xs`. */
export function quantile(xs: number[], q: number): number {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

// ----- Daily trend -----

export type DailyTrend = "up" | "down";
/** The daily trend is the last closed day against this EMA of daily closes. */
export const TREND_EMA = 50;
const DAY_SEC = 86_400;

/** Gold's daily trend at a time: the last daily close that ended before it, above or below the 50-day EMA. */
export function dailyTrend(d1: Candle[], nowSec: number): DailyTrend | null {
  const closed = d1.filter((k) => k.time + DAY_SEC <= nowSec);
  if (closed.length < TREND_EMA + 10) return null;
  const e = ema(
    closed.map((k) => k.close),
    TREND_EMA,
  );
  return closed[closed.length - 1].close > e[e.length - 1] ? "up" : "down";
}

/**
 * The same daily trend for any time in a run of intraday bars, for backtests: the bars are folded into UTC days,
 * and a time sees only the days before its own.
 */
export function dailyTrendLookup(bars: Candle[]): (sec: number) => DailyTrend | null {
  const days: { day: number; close: number }[] = [];
  for (const b of bars) {
    const d = Math.floor(b.time / DAY_SEC);
    if (days.length && days[days.length - 1].day === d) days[days.length - 1].close = b.close;
    else days.push({ day: d, close: b.close });
  }
  const e = ema(
    days.map((d) => d.close),
    TREND_EMA,
  );
  const byDay = new Map(days.map((d, i) => [d.day, i]));
  return (sec) => {
    // The last day with bars before this one (skipping weekends and holidays).
    let d = Math.floor(sec / DAY_SEC) - 1;
    for (let k = 0; k < 7; k++, d--) {
      const i = byDay.get(d);
      if (i === undefined) continue;
      return i < TREND_EMA + 10 ? null : days[i].close > e[i] ? "up" : "down";
    }
    return null;
  };
}
