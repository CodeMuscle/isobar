import type { BtTrade } from "./backtest";
import type { Candle } from "./types";

/** Below SMALL_SAMPLE trades results say little; below TINY_SAMPLE they say almost nothing. */
export const SMALL_SAMPLE = 30;
export const TINY_SAMPLE = 10;

export interface BtMetrics {
  trades: number;
  /** Net result as a share of the starting balance. */
  returnPct: number;
  longestWinStreak: number;
  longestLossStreak: number;
  /** Median time in a trade, ms. */
  medianHoldMs: number | null;
  largestWin: number | null;
  largestLoss: number | null;
  /** Spread, slippage and commission paid across all trades. */
  costs: number;
  /** Costs as a share of gross profit before costs; null with no gross profit. */
  costShare: number | null;
  /** Net profit over the deepest drawdown; null without a drawdown. */
  recovery: number | null;
  /**
   * Mean over standard deviation of per-trade results in R. Per trade, not annualised.
   * Null below SMALL_SAMPLE trades or with no spread of results, where it would mislead.
   */
  sharpe: number | null;
  /** As sharpe, with only losing trades in the denominator. */
  sortino: number | null;
  /** Long and short split. */
  longs: { trades: number; net: number };
  shorts: { trades: number; net: number };
  sample: "tiny" | "small" | "ok";
}

/** The planned risk in dollars for a backtest trade. */
export const tradeRisk = (t: BtTrade) => Math.abs(t.entry - t.stop) * t.lots * 100;

/** A trade's result in R (multiples of its planned risk). */
export const tradeR = (t: BtTrade) => {
  const risk = tradeRisk(t);
  return risk > 0 ? t.pnl / risk : 0;
};

function streaks(ts: BtTrade[]) {
  let w = 0;
  let l = 0;
  let bestW = 0;
  let bestL = 0;
  for (const t of ts) {
    if (t.pnl > 0) {
      w++;
      l = 0;
    } else {
      l++;
      w = 0;
    }
    bestW = Math.max(bestW, w);
    bestL = Math.max(bestL, l);
  }
  return { bestW, bestL };
}

const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

function deepestDrawdown(ts: BtTrade[], balance: number) {
  let eq = balance;
  let peak = balance;
  let dd = 0;
  for (const t of ts) {
    eq += t.pnl;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
  }
  return dd;
}

export function btMetrics(trades: BtTrade[], balance: number): BtMetrics {
  const ts = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  const n = ts.length;
  const net = ts.reduce((a, t) => a + t.pnl, 0);
  const { bestW, bestL } = streaks(ts);
  const holds = ts.map((t) => t.exitTime - t.entryTime).sort((a, b) => a - b);
  const costs = ts.reduce((a, t) => a + (t.cost ?? 0), 0);
  const grossBefore = ts.reduce((a, t) => a + Math.max(0, t.pnl + (t.cost ?? 0)), 0);
  const dd = deepestDrawdown(ts, balance);

  const rs = ts.map(tradeR);
  let sharpe: number | null = null;
  let sortino: number | null = null;
  if (n >= SMALL_SAMPLE) {
    const m = mean(rs);
    const sd = Math.sqrt(rs.reduce((a, r) => a + (r - m) ** 2, 0) / (n - 1));
    const down = Math.sqrt(rs.reduce((a, r) => a + Math.min(0, r) ** 2, 0) / n);
    sharpe = sd > 1e-9 ? m / sd : null;
    sortino = down > 1e-9 ? m / down : null;
  }
  const side = (s: 1 | -1) => {
    const x = ts.filter((t) => t.side === s);
    return { trades: x.length, net: x.reduce((a, t) => a + t.pnl, 0) };
  };

  return {
    trades: n,
    returnPct: balance > 0 ? (net / balance) * 100 : 0,
    longestWinStreak: bestW,
    longestLossStreak: bestL,
    medianHoldMs: n ? holds[Math.floor(n / 2)] : null,
    largestWin: n && ts.some((t) => t.pnl > 0) ? Math.max(...ts.map((t) => t.pnl)) : null,
    largestLoss: n && ts.some((t) => t.pnl <= 0) ? Math.min(...ts.map((t) => t.pnl)) : null,
    costs,
    costShare: grossBefore > 0 ? costs / grossBefore : null,
    recovery: dd > 0 ? net / dd : null,
    sharpe,
    sortino,
    longs: side(1),
    shorts: side(-1),
    sample: n < TINY_SAMPLE ? "tiny" : n < SMALL_SAMPLE ? "small" : "ok",
  };
}

export interface SplitHalf {
  label: "In sample" | "Out of sample";
  from: number;
  to: number;
  trades: BtTrade[];
  /** Balance when this part starts. */
  balance: number;
}

/**
 * Splits a run by time: trades that enter before the cut are in sample, the rest out of sample.
 * `share` is the in-sample part of the bars, 0.5 to 0.9.
 */
export function splitSample(candles: Candle[], trades: BtTrade[], balance: number, share: number): SplitHalf[] | null {
  if (candles.length < 2) return null;
  const s = Math.min(0.9, Math.max(0.5, share));
  const cutIndex = Math.floor(candles.length * s);
  const cut = candles[cutIndex].time * 1000;
  const first = candles[0].time * 1000;
  const last = candles[candles.length - 1].time * 1000;
  const inS = trades.filter((t) => t.entryTime < cut);
  const outS = trades.filter((t) => t.entryTime >= cut);
  return [
    { label: "In sample", from: first, to: cut, trades: inS, balance },
    {
      label: "Out of sample",
      from: cut,
      to: last,
      trades: outS,
      balance: balance + inS.reduce((a, t) => a + t.pnl, 0),
    },
  ];
}

/** A short, stable id for a set of bars, so a result can be traced to the exact data it ran on. */
export function fingerprint(candles: Candle[]): string {
  let h = 0x811c9dc5;
  const mix = (v: number) => {
    // FNV-1a over the value's text; prices to the cent.
    const s = Number.isInteger(v) ? String(v) : v.toFixed(2);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  for (const k of candles) {
    mix(k.time);
    mix(k.open);
    mix(k.high);
    mix(k.low);
    mix(k.close);
  }
  return h.toString(16).padStart(8, "0");
}
