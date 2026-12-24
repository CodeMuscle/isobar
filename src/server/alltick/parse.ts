import { z } from "zod";
import type { Candle, Timeframe } from "@/lib/types";

/** AllTick status codes (error_code_description.md in their API repo). */
export class AllTickError extends Error {
  constructor(
    public readonly ret: number,
    message: string,
  ) {
    super(`AllTick ${ret}: ${message}`);
  }
  get isRateLimit() {
    return this.ret === 429 || this.ret === 605 || this.ret === 606;
  }
  /** Bad token, or a code this token may not use. Retrying won't help. */
  get isRefusal() {
    return this.ret === 401 || this.ret === 600 || this.ret === 603 || this.ret === 604;
  }
}

/** kline_type values from the K-line API. */
export const KLINE_TYPE: Record<Timeframe | "4h" | "1d", number> = {
  "1m": 1,
  "5m": 2,
  "15m": 3,
  "1h": 5,
  "4h": 7,
  "1d": 8,
};

const num = z.coerce.number().finite();

export const klineResponse = z.object({
  ret: z.number(),
  msg: z.string().optional().default(""),
  data: z
    .object({
      kline_list: z
        .array(
          z.object({
            timestamp: num,
            open_price: num,
            high_price: num,
            low_price: num,
            close_price: num,
          }),
        )
        .nullish(),
    })
    .nullish(),
});

export function toCandles(body: unknown): Candle[] {
  const parsed = klineResponse.safeParse(body);
  if (!parsed.success) throw new Error("Unexpected AllTick K-line response");
  const r = parsed.data;
  if (r.ret !== 200) throw new AllTickError(r.ret, r.msg);
  return (r.data?.kline_list ?? [])
    .map((k) => ({
      time: k.timestamp > 1e12 ? Math.floor(k.timestamp / 1000) : k.timestamp,
      open: k.open_price,
      high: k.high_price,
      low: k.low_price,
      close: k.close_price,
    }))
    .sort((a, b) => a.time - b.time)
    .filter((c, i, a) => i === 0 || c.time !== a[i - 1].time);
}

/** A WebSocket frame. Pushes carry cmd_id 22998 (trade tick); replies carry ret. */
export const wsMessage = z.object({
  cmd_id: z.number(),
  seq_id: z.number().optional(),
  ret: z.number().optional(),
  msg: z.string().optional(),
  data: z.unknown().optional(),
});

export const tradeTick = z.object({
  code: z.string(),
  tick_time: num,
  price: num,
});

/** tick_time is documented in milliseconds but the example shows seconds; accept both. */
export const tickMs = (t: number) => (t < 1e12 ? t * 1000 : t);
