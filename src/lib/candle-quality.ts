import type { Candle } from "./types";

export type CandleIssueKind = "duplicate" | "order" | "ohlc" | "future" | "gap" | "outlier";

export interface CandleIssue {
  kind: CandleIssueKind;
  count: number;
  /** Bar time (epoch seconds) of the first case. */
  first: number;
  detail: string;
}

export interface CandleQuality {
  bars: number;
  first: number | null;
  last: number | null;
  issues: CandleIssue[];
  /** True when nothing would change a backtest's result: no duplicates, bad order, bad bars or future bars. */
  usable: boolean;
}

/** Issues that make bars wrong, as opposed to ones that only make them incomplete or unusual. */
export const SEVERE: ReadonlySet<CandleIssueKind> = new Set(["duplicate", "order", "ohlc", "future"]);

const DAY = 86_400;

/** Gold and FX trade round the clock on weekdays, with a short daily break and the weekend shut. */
function expectedGap(a: number, b: number, tfSec: number): boolean {
  // Any gap that touches Saturday (UTC) is the weekend.
  for (let t = a; t <= b; t += 3600) if (new Date(t * 1000).getUTCDay() === 6) return true;
  // The daily maintenance break is about an hour.
  return b - a <= Math.max(2 * tfSec, 75 * 60);
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

/**
 * Checks a run of candles for the faults that quietly spoil a backtest: repeated or out-of-order bars,
 * impossible prices, bars from the future, unexplained gaps and outliers. It reports; it changes nothing.
 */
export function checkCandles(candles: Candle[], tfSec: number, nowMs = Date.now()): CandleQuality {
  const found = new Map<CandleIssueKind, CandleIssue>();
  const add = (kind: CandleIssueKind, time: number, detail: string) => {
    const x = found.get(kind);
    if (x) x.count++;
    else found.set(kind, { kind, count: 1, first: time, detail });
  };
  const seen = new Set<number>();
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (seen.has(c.time)) add("duplicate", c.time, "The same bar time appears more than once");
    seen.add(c.time);
    if (i > 0 && c.time < candles[i - 1].time) add("order", c.time, "A bar comes before the one in front of it");
    const vals = [c.open, c.high, c.low, c.close];
    if (
      vals.some((v) => !Number.isFinite(v) || v <= 0) ||
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close) ||
      c.high < c.low
    )
      add("ohlc", c.time, "High, low, open and close don't fit together");
    // A bar may open up to one bar ahead of the clock (the bar being built).
    if (c.time * 1000 > nowMs + tfSec * 1000) add("future", c.time, "A bar is dated in the future");
    if (i > 0 && tfSec < DAY) {
      const prev = candles[i - 1];
      const gap = c.time - prev.time;
      if (gap > tfSec && !expectedGap(prev.time, c.time, tfSec))
        add("gap", prev.time, `Bars are missing during market hours (${Math.round(gap / 60)} minutes)`);
    }
  }
  // Outliers: a bar whose range is far beyond the usual, or a jump between closes far beyond the usual.
  if (candles.length >= 30) {
    const ranges = candles.map((c) => c.high - c.low);
    const moves = candles.slice(1).map((c, i) => Math.abs(c.close - candles[i].close));
    const mr = median(ranges);
    const mm = median(moves);
    candles.forEach((c, i) => {
      const range = c.high - c.low;
      const move = i > 0 ? Math.abs(c.close - candles[i - 1].close) : 0;
      if ((mr > 0 && range > 12 * mr) || (mm > 0 && move > 15 * mm))
        add("outlier", c.time, "A bar moves far more than usual; check it against another source");
    });
  }
  const issues = [...found.values()];
  return {
    bars: candles.length,
    first: candles[0]?.time ?? null,
    last: candles[candles.length - 1]?.time ?? null,
    issues,
    usable: !issues.some((i) => SEVERE.has(i.kind)),
  };
}
