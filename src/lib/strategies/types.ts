import type { Candle, Timeframe } from "../types";

export type Direction = "long" | "short";

export type Family = "CRT" | "ICT" | "SMC" | "Trend" | "Momentum" | "Breakout" | "Reversal";

/**
 * A setup a detector found in the candles. `active` means its conditions hold on the latest
 * bar; `watch` means it is forming or waiting for a trigger.
 */
export interface Setup {
  id: string;
  strategy: string;
  family: Family;
  direction: Direction;
  status: "active" | "watch";
  /** Bar time (epoch seconds) the setup was found on. */
  time: number;
  entry: number | null;
  stop: number | null;
  target: number | null;
  /** Reward-to-risk at `entry`, or null without all three levels. */
  rr: number | null;
  reason: string;
  confirmations: string[];
}

/** A horizontal level to draw on the chart. */
export interface Level {
  price: number;
  label: string;
  tone: "up" | "down" | "info" | "amber" | "muted";
  dashed?: boolean;
}

export interface Context {
  /** Market structure trend on the chart's timeframe. */
  trend: "up" | "down" | "range";
  /** Trend on the CRT range timeframe. */
  htfTrend: "up" | "down" | "range";
  /** Price vs the New York midnight open. */
  dailyBias: "premium" | "discount" | null;
  midnightOpen: number | null;
  killZone: string | null;
  nextKillZone: { name: string; start: number } | null;
  silverBullet: { name: string; end: number } | null;
  crtTimeframe: string;
}

export interface StrategyInput {
  candles: Candle[];
  tf: Timeframe;
  decimals: number;
  /** The previous New York trading day's high and low, from daily history. When missing, the chart's own bars are used if they cover the whole day. */
  prevDay?: { high: number; low: number } | null;
  /** Gold's daily trend (last daily close against the 50-day EMA). London breakout trades only with it; unknown, it only watches. */
  dailyTrend?: "up" | "down" | null;
}

export interface StrategyResult {
  setups: Setup[];
  levels: Level[];
  context: Context;
}
