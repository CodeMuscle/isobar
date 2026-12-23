import "server-only";
import type { Candle, HistoryTf } from "@/lib/types";
import { joinUrl } from "@/lib/url";
import type { CreditLimiter } from "../credit-limiter";
import { logger, redact } from "../log";
import {
  parseBatch,
  priceResponse,
  quoteResponse,
  tdError,
  timeSeriesResponse,
  toCandles,
  TwelveDataError,
} from "./parse";

const log = logger("twelvedata.rest");

const INTERVAL: Record<HistoryTf, string> = {
  "1d": "1day",
  "4h": "4h",
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "1h": "1h",
};

export class BudgetExceededError extends Error {
  constructor(public readonly retryInMs: number) {
    super("Twelve Data credit budget for this app is used up for now");
  }
}

export class TwelveDataRest {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly limiter: CreditLimiter,
  ) {}

  private async get(path: string, params: Record<string, string>, credits: number): Promise<unknown> {
    if (!this.limiter.tryTake(credits)) throw new BudgetExceededError(this.limiter.waitMs(credits));
    const url = joinUrl(this.baseUrl, path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    // Key goes in a header, not the URL, so it never lands in proxy or access logs.
    const res = await fetch(url, {
      headers: { Authorization: `apikey ${this.apiKey}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const left = res.headers.get("api-credits-left");
    if (left !== null && Number(left) <= 0) this.limiter.blockUntilNextMinute();
    if (!res.ok) throw new Error(`Twelve Data HTTP ${res.status} for ${redact(url.pathname)}`);
    const body: unknown = await res.json();
    const err = tdError.safeParse(body);
    if (err.success) {
      const e = new TwelveDataError(err.data.code, err.data.message);
      if (e.isRateLimit) this.limiter.blockUntilNextMinute();
      throw e;
    }
    return body;
  }

  /** Latest prices, 1 credit per symbol. */
  async prices(symbols: string[]) {
    const body = await this.get("/price", { symbol: symbols.join(",") }, symbols.length);
    const out = parseBatch(body, symbols, priceResponse);
    for (const v of out.values())
      if (v instanceof TwelveDataError && v.isRateLimit) this.limiter.blockUntilNextMinute();
    return out;
  }

  /** Quotes (previous close, market open flag), 1 credit per symbol. */
  async quotes(symbols: string[]) {
    const body = await this.get("/quote", { symbol: symbols.join(",") }, symbols.length);
    return parseBatch(body, symbols, quoteResponse);
  }

  /** Candles in ascending time order, 1 credit. */
  async candles(symbol: string, tf: HistoryTf, outputsize = 200): Promise<Candle[]> {
    const body = await this.get(
      "/time_series",
      {
        symbol,
        interval: INTERVAL[tf],
        outputsize: String(outputsize),
        timezone: "UTC",
      },
      1,
    );
    const parsed = timeSeriesResponse.safeParse(body);
    if (!parsed.success) {
      log.warn("unexpected time_series shape", { symbol, tf });
      throw new Error("Unexpected time_series response");
    }
    return toCandles(parsed.data);
  }
}
