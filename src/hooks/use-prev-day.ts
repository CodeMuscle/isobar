"use client";

import { useMemo } from "react";
import { useHistory } from "./use-history";
import type { PrevDay } from "@/lib/strategies/gold-setups";
import { dailyTrend, type DailyTrend } from "@/lib/strategies/indicators";

/**
 * Gold's previous trading day high and low, from daily history (the same bar Key levels shows as
 * PDH and PDL). Null until the daily candles load; the Previous Day High/Low setup then falls back
 * to the chart's own bars when they cover the whole day.
 */
export function usePrevDay(): PrevDay | null {
  const d1 = useHistory("XAUUSD", "1d", false).candles;
  return useMemo(() => {
    const prev = d1.length >= 2 ? d1[d1.length - 2] : null;
    return prev ? { high: prev.high, low: prev.low } : null;
  }, [d1]);
}

/**
 * Gold's daily trend for London breakout (see dailyTrend): the days before the latest daily bar, which is taken as
 * today's and still forming. Null until the daily candles load.
 */
export function useDailyTrend(): DailyTrend | null {
  const d1 = useHistory("XAUUSD", "1d", false).candles;
  return useMemo(() => (d1.length ? dailyTrend(d1, d1[d1.length - 1].time) : null), [d1]);
}
