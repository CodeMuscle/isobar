import { z } from "zod";
import type { Candle } from "@/lib/types";

/** Twelve Data answers errors with HTTP 200 and {status:"error", code, message}. */
export const tdError = z.object({
  status: z.literal("error"),
  code: z.number(),
  message: z.string(),
});

const num = z.union([z.string(), z.number()]).transform(Number).pipe(z.number().finite());

export const priceResponse = z.object({ price: num });

export const quoteResponse = z.object({
  symbol: z.string(),
  close: num,
  previous_close: num.optional(),
  is_market_open: z.boolean().optional(),
  timestamp: z.number().optional(),
});

export const timeSeriesResponse = z.object({
  status: z.literal("ok").optional(),
  values: z.array(
    z.object({
      datetime: z.string(),
      open: num,
      high: num,
      low: num,
      close: num,
    }),
  ),
});

/** Parses a batch response: a single symbol returns the object itself, several return a map. */
export function parseBatch<T>(body: unknown, symbols: string[], schema: z.ZodType<T>): Map<string, T | Error> {
  const out = new Map<string, T | Error>();
  const entries: [string, unknown][] =
    symbols.length === 1 ? [[symbols[0], body]] : symbols.map((s) => [s, (body as Record<string, unknown>)?.[s]]);
  for (const [sym, raw] of entries) {
    const err = tdError.safeParse(raw);
    if (err.success) {
      out.set(sym, new TwelveDataError(err.data.code, err.data.message));
      continue;
    }
    const ok = schema.safeParse(raw);
    out.set(sym, ok.success ? ok.data : new Error(`Unexpected response for ${sym}`));
  }
  return out;
}

/** "2026-12-13 10:05:00" (requested in UTC) or "2026-12-13" → epoch seconds. */
export function parseTdDatetime(s: string): number {
  const iso = s.length === 10 ? `${s}T00:00:00Z` : `${s.replace(" ", "T")}Z`;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`Bad datetime ${s}`);
  return Math.floor(ms / 1000);
}

export function toCandles(body: z.infer<typeof timeSeriesResponse>): Candle[] {
  return body.values
    .map((v) => ({
      time: parseTdDatetime(v.datetime),
      open: v.open,
      high: v.high,
      low: v.low,
      close: v.close,
    }))
    .sort((a, b) => a.time - b.time);
}

export class TwelveDataError extends Error {
  constructor(
    public readonly code: number,
    message: string,
  ) {
    super(`Twelve Data ${code}: ${message}`);
  }
  /** 429: account out of credits. 400/401/403/404: bad symbol, key, or not on this plan (permanent). */
  get isRateLimit() {
    return this.code === 429;
  }
  get isPlanOrAuth() {
    return this.code === 400 || this.code === 401 || this.code === 403 || this.code === 404;
  }
}
