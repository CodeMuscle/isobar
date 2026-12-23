import "server-only";
import { z } from "zod";
import type { Candle, HistoryTf } from "@/lib/types";
import { joinUrl } from "@/lib/url";
import { backoffMs } from "./backoff";
import { logger } from "./log";

const log = logger("coinbase");

const ticker = z.object({
  type: z.literal("ticker"),
  product_id: z.string(),
  price: z.coerce.number(),
  open_24h: z.coerce.number().optional(),
  time: z.string().optional(),
});

export interface CoinbaseHandlers {
  onTick: (price: number, open24h: number | null, tsMs: number) => void;
  onStatus: (connected: boolean, reason?: string) => void;
}

/** Free public ticker stream for BTC-USD; needs no key and costs no Twelve Data credits. */
export class CoinbaseTicker {
  private ws: WebSocket | null = null;
  private stopped = true;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private lastMsg = 0;

  constructor(
    private readonly url: string,
    private readonly product: string,
    private readonly handlers: CoinbaseHandlers,
  ) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
    // Coinbase's ticker is busy; 30s of silence means the socket is dead even if not closed.
    this.watchdog = setInterval(() => {
      if (this.ws && this.lastMsg && Date.now() - this.lastMsg > 30_000) {
        this.lastMsg = 0;
        this.ws.close();
      }
    }, 10_000);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.ws?.close();
    this.ws = null;
  }

  private connect() {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    let down = false;
    // Node's WebSocket fires only "error" (no "close") when a connection fails before opening,
    // so both events funnel into one handler, once per socket.
    const onDown = (reason: string) => {
      if (down) return;
      down = true;
      clearTimeout(connectTimeout);
      this.handlers.onStatus(false, reason);
      if (this.stopped || this.ws !== ws) return;
      const wait = backoffMs(this.attempt++);
      log.warn("reconnecting", { reason, inMs: wait });
      this.timer = setTimeout(() => this.connect(), wait);
    };
    const connectTimeout = setTimeout(() => {
      onDown("connect timeout");
      ws.close();
    }, 15_000);
    ws.addEventListener("open", () => {
      clearTimeout(connectTimeout);
      this.lastMsg = Date.now();
      ws.send(
        JSON.stringify({
          type: "subscribe",
          product_ids: [this.product],
          channels: ["ticker"],
        }),
      );
      this.handlers.onStatus(true);
      log.info("connected", { product: this.product });
    });
    ws.addEventListener("message", (ev) => {
      this.lastMsg = Date.now();
      let raw: unknown;
      try {
        raw = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const t = ticker.safeParse(raw);
      if (!t.success) return;
      this.attempt = 0;
      const ts = t.data.time ? Date.parse(t.data.time) : Date.now();
      this.handlers.onTick(t.data.price, t.data.open_24h ?? null, Number.isNaN(ts) ? Date.now() : ts);
    });
    ws.addEventListener("close", (ev) => onDown(`closed ${ev.code}`));
    ws.addEventListener("error", () => onDown("connection error"));
  }
}

const GRANULARITY: Record<HistoryTf, number> = {
  "1d": 86400,
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  // Coinbase has no 4-hour candles: the hub folds hourly ones.
  "4h": 3600,
};
const cbCandles = z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]));

/** Public candles endpoint: rows are [time, low, high, open, close, volume], newest first. */
export async function coinbaseCandles(baseUrl: string, product: string, tf: HistoryTf): Promise<Candle[]> {
  const url = joinUrl(baseUrl, `/products/${encodeURIComponent(product)}/candles`);
  url.searchParams.set("granularity", String(GRANULARITY[tf]));
  const res = await fetch(url, {
    headers: { "User-Agent": "isobar/1.0", Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Coinbase HTTP ${res.status}`);
  const rows = cbCandles.parse(await res.json());
  return rows
    .map(([time, low, high, open, close]) => ({ time, open, high, low, close }))
    .sort((a, b) => a.time - b.time);
}
