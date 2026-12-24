import "server-only";
import { z } from "zod";
import type { Candle, HistoryTf } from "@/lib/types";
import { joinUrl } from "@/lib/url";

const num = z.coerce.number().finite();

/**
 * A quote from REST or the stream. Streamed ticks may carry only bid/ask (MetaTrader style),
 * so mid is derived when it's missing; field names are matched case-insensitively.
 */
export const biquoteTick = z.preprocess(
  (raw) =>
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.charAt(0).toLowerCase() + k.slice(1), v]))
      : raw,
  z
    .object({
      symbol: z.string(),
      mid: num.optional(),
      bid: num.optional(),
      ask: num.optional(),
      price: num.optional(),
      last: num.optional(),
      dayDiffPercent: num.optional(),
      timestamp: z.string().optional(),
      lastQuoteAt: z.string().optional(),
      marketState: z.enum(["open", "closed"]).optional(),
      stale: z.boolean().optional(),
    })
    .transform((t, ctx) => {
      const mid =
        t.mid ??
        (t.bid !== undefined && t.ask !== undefined && t.bid > 0 && t.ask > 0 ? (t.bid + t.ask) / 2 : undefined) ??
        t.price ??
        (t.last ? t.last : undefined) ??
        t.bid;
      if (mid === undefined || !(mid > 0)) {
        ctx.addIssue({ code: "custom", message: "no price" });
        return z.NEVER;
      }
      return { ...t, mid };
    }),
);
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

const INTERVAL: Record<HistoryTf, string> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "1h": "1h",
  "4h": "4h",
  "1d": "1d",
};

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

/** Latest quotes for several symbols in one request (biquote allows 15,000 requests a minute). */
export async function fetchLatest(base: string, symbols: string[]): Promise<BiquoteTick[]> {
  const url = joinUrl(base, "/api/latest");
  for (const s of symbols) url.searchParams.append("symbols", s);
  url.searchParams.set("allowStale", "true");
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`biquote HTTP ${res.status} for /api/latest`);
  return extractTicks(await res.json());
}

/** Pulls every quote out of whatever shape a response or stream message has. */
export function extractTicks(raw: unknown, symbolHint?: string): BiquoteTick[] {
  const out: BiquoteTick[] = [];
  const visit = (v: unknown, hint?: string, depth = 0) => {
    if (depth > 4 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      // [symbol, tick] pairs as well as plain lists
      if (v.length === 2 && typeof v[0] === "string" && v[1] && typeof v[1] === "object")
        return visit(v[1], v[0], depth + 1);
      return v.forEach((x) => visit(x, hint, depth + 1));
    }
    const obj = v as Record<string, unknown>;
    const withSymbol = obj.symbol || obj.Symbol ? obj : hint ? { ...obj, symbol: hint } : obj;
    const t = biquoteTick.safeParse(withSymbol);
    if (t.success) return void out.push(t.data);
    // Keyed by symbol ({ XAUUSD: {...} }) or wrapped ({ data: [...] }).
    for (const [k, x] of Object.entries(obj)) visit(x, /^[A-Z0-9._]{3,15}$/.test(k) ? k : hint, depth + 1);
  };
  visit(raw, symbolHint);
  return out;
}

export async function fetchTick(base: string, symbol: string): Promise<BiquoteTick> {
  const body = await get(base, `/api/${encodeURIComponent(symbol)}`, { allowStale: "true" });
  const t = biquoteTick.safeParse(body);
  if (!t.success) throw new Error(`Unexpected biquote quote for ${symbol}`);
  return t.data;
}

/** Candles, oldest first. biquote sends newest first and includes the forming bar. */
export async function fetchCandles(base: string, symbol: string, tf: HistoryTf, limit = 300): Promise<Candle[]> {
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
