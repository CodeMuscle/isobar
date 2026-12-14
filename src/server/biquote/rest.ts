import "server-only";
import { z } from "zod";
import type { Candle, Timeframe } from "@/lib/types";
import { joinUrl } from "@/lib/url";

const num = z.coerce.number().finite();

export const biquoteTick = z.object({
  symbol: z.string(),
  mid: num,
  bid: num.optional(),
  ask: num.optional(),
  dayDiffPercent: num.optional(),
  timestamp: z.string().optional(),
  lastQuoteAt: z.string().optional(),
  marketState: z.enum(["open", "closed"]).optional(),
  stale: z.boolean().optional(),
});
export type BiquoteTick = z.infer<typeof biquoteTick>;

/** When the quote was taken, in epoch ms (falls back to now). */
export function tickTime(t: BiquoteTick): number {
  const ms = Date.parse(t.lastQuoteAt ?? t.timestamp ?? "");
  return Number.isFinite(ms) ? ms : Date.now();
}

/** The price `dayDiffPercent` is measured from. */
export function dayReference(t: BiquoteTick): number | null {
  if (t.dayDiffPercent === undefined || t.dayDiffPercent <= -100) return null;
  return t.mid / (1 + t.dayDiffPercent / 100);
}

const bars = z.object({
  bars: z
    .array(
      z.object({
        openTime: z.string(),
        open: num,
        high: num,
        low: num,
        close: num,
      }),
    )
    .default([]),
});

const INTERVAL: Record<Timeframe | "1d", string> = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1h", "1d": "1d" };

async function get(base: string, path: string, params: Record<string, string> = {}) {
  const url = joinUrl(base, path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`biquote HTTP ${res.status} for ${url.pathname}`);
  return (await res.json()) as unknown;
}

export async function fetchTick(base: string, symbol: string): Promise<BiquoteTick> {
  const body = await get(base, `/api/${encodeURIComponent(symbol)}`, { allowStale: "true" });
  const t = biquoteTick.safeParse(body);
  if (!t.success) throw new Error(`Unexpected biquote quote for ${symbol}`);
  return t.data;
}

/** Candles, oldest first. biquote sends newest first and includes the forming bar. */
export async function fetchCandles(base: string, symbol: string, tf: Timeframe | "1d", limit = 300): Promise<Candle[]> {
  const body = await get(base, `/api/${encodeURIComponent(symbol)}/ohlc`, {
    interval: INTERVAL[tf],
    limit: String(limit),
  });
  const parsed = bars.safeParse(body);
  if (!parsed.success) throw new Error(`Unexpected biquote candles for ${symbol}`);
  return parsed.data.bars
    .map((b) => ({
      time: Math.floor(Date.parse(b.openTime) / 1000),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    }))
    .filter((c) => Number.isFinite(c.time))
    .sort((a, b) => a.time - b.time)
    .filter((c, i, a) => i === 0 || c.time !== a[i - 1].time);
}

/** The first candidate biquote quotes (within the last week), with its latest tick. */
export async function resolveSymbol(
  base: string,
  candidates: string[],
): Promise<{ symbol: string; tick: BiquoteTick } | null> {
  for (const c of candidates) {
    try {
      const tick = await fetchTick(base, c);
      if (Date.now() - tickTime(tick) < 7 * 864e5) return { symbol: tick.symbol || c, tick };
    } catch {
      // not listed; try the next name
    }
  }
  return null;
}
