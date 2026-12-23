import "server-only";
import { randomUUID } from "node:crypto";
import type { Candle, Timeframe } from "@/lib/types";
import { joinUrl } from "@/lib/url";
import { AllTickError, KLINE_TYPE, toCandles } from "./parse";
import type { RateGate } from "./gate";

export class AllTickRest {
  constructor(
    private readonly baseUrl: string,
    private readonly klinePath: string,
    private readonly token: string,
    private readonly gate: RateGate,
  ) {}

  /** Candles, oldest first. One request; at most 500 bars. */
  candles(code: string, tf: Timeframe | "4h" | "1d", count = 300): Promise<Candle[]> {
    return this.gate.run(async () => {
      const url = joinUrl(this.baseUrl, this.klinePath);
      url.searchParams.set("token", this.token);
      url.searchParams.set(
        "query",
        JSON.stringify({
          trace: randomUUID(),
          data: {
            code,
            kline_type: KLINE_TYPE[tf],
            kline_timestamp_end: 0,
            query_kline_num: Math.min(500, count),
            adjust_type: 0,
          },
        }),
      );
      const res = await fetch(url, {
        headers: { "X-API-Key": this.token },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429) {
        this.gate.backoff(60_000);
        throw new AllTickError(429, "rate limit");
      }
      if (!res.ok) throw new Error(`AllTick HTTP ${res.status}`);
      try {
        return toCandles(await res.json());
      } catch (e) {
        if (e instanceof AllTickError && e.isRateLimit) this.gate.backoff(60_000);
        throw e;
      }
    });
  }
}
