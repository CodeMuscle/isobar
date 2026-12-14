import "server-only";
import { applyTick } from "@/lib/candles";
import { INSTRUMENT_IDS, tfSeconds } from "@/lib/instruments";
import type {
  Candle,
  CandlesResponse,
  FeedState,
  InstrumentId,
  InstrumentSnapshot,
  StreamEvent,
  Timeframe,
} from "@/lib/types";
import { coinbaseCandles, CoinbaseTicker } from "./coinbase";
import { CreditLimiter, pricePollIntervalMs } from "./credit-limiter";
import { env, type Env } from "./env";
import { logger } from "./log";
import { TwelveDataError } from "./twelvedata/parse";
import { BudgetExceededError, TwelveDataRest } from "./twelvedata/rest";
import { TwelveDataSocket } from "./twelvedata/ws";

const log = logger("hub");

type Source = "twelvedata" | "coinbase";
type Transport = "ws" | "rest" | "none";
type Listener = (ev: StreamEvent) => void;

interface CandleEntry {
  candles: Candle[];
  fetchedAt: number;
  source: string;
  error?: string;
  inflight?: Promise<void>;
}

const CANDLE_TTL_MS: Record<Timeframe, number> = {
  "1m": 5 * 60_000,
  "5m": 10 * 60_000,
  "15m": 20 * 60_000,
  "1h": 60 * 60_000,
};
const QUOTE_REFRESH_MS = 60 * 60_000;
const WS_STALE_MS = 5 * 60_000;
const COINBASE_STALE_MS = 30_000;
const BROADCAST_MIN_GAP_MS = 250;

/**
 * The only place that talks to market data providers. Every browser tab subscribes here over
 * SSE, so upstream usage stays the same however many people have the page open.
 */
export class MarketHub {
  private readonly cfg: Env;
  private readonly limiter: CreditLimiter;
  private readonly rest: TwelveDataRest | null;
  private readonly snaps = new Map<InstrumentId, InstrumentSnapshot>();
  private readonly listeners = new Map<Listener, () => void>();
  private readonly candles = new Map<string, CandleEntry>();
  private readonly transport = new Map<InstrumentId, Transport>();
  private readonly tdSymbolToId = new Map<string, InstrumentId>();
  private readonly idToTdSymbol = new Map<InstrumentId, string>();
  private readonly sources = new Map<InstrumentId, Source>();
  private readonly pendingBroadcast = new Map<InstrumentId, ReturnType<typeof setTimeout>>();
  private readonly lastBroadcast = new Map<InstrumentId, number>();
  /** Symbols the Twelve Data plan refuses; never polled or subscribed again in this process. */
  private readonly refused = new Set<InstrumentId>();

  private running = false;
  private tdSocket: TwelveDataSocket | null = null;
  private coinbase: CoinbaseTicker | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private quoteTimer: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private pollIntervalMs = Infinity;

  constructor(cfg: Env = env()) {
    this.cfg = cfg;
    this.limiter = new CreditLimiter(cfg.TWELVEDATA_CREDITS_PER_MINUTE, cfg.TWELVEDATA_CREDITS_PER_DAY);
    this.rest = cfg.TWELVEDATA_API_KEY
      ? new TwelveDataRest(cfg.TWELVEDATA_REST_URL, cfg.TWELVEDATA_API_KEY, this.limiter)
      : null;
    const tdSym: Record<InstrumentId, string> = {
      XAUUSD: cfg.TD_SYMBOL_XAUUSD,
      BTCUSD: cfg.TD_SYMBOL_BTCUSD,
      WTOIL: cfg.TD_SYMBOL_WTOIL,
      USTEC: cfg.TD_SYMBOL_USTEC,
    };
    for (const id of INSTRUMENT_IDS) {
      const source: Source = id === "BTCUSD" && cfg.BTC_SOURCE === "coinbase" ? "coinbase" : "twelvedata";
      this.sources.set(id, source);
      if (source === "twelvedata") {
        this.tdSymbolToId.set(tdSym[id], id);
        this.idToTdSymbol.set(id, tdSym[id]);
      }
      this.transport.set(id, "none");
      const unconfigured = source === "twelvedata" && !this.rest;
      this.snaps.set(id, {
        id,
        price: null,
        reference: null,
        referenceLabel: source === "coinbase" ? "24h" : "prev close",
        updatedAt: null,
        marketOpen: source === "coinbase" ? true : null,
        state: unconfigured ? "unconfigured" : "connecting",
        source: source === "coinbase" ? "Coinbase" : "Twelve Data",
        staleAfterMs: COINBASE_STALE_MS,
        message: unconfigured ? "Server has no Twelve Data API key" : undefined,
      });
    }
  }

  // ---------- subscriptions ----------

  /** `onClose` is called if the server shuts down, so the SSE response can end. */
  subscribe(fn: Listener, onClose: () => void = () => {}): () => void {
    if (this.shuttingDown) {
      onClose();
      return () => {};
    }
    this.listeners.set(fn, onClose);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.start();
    fn({
      type: "snapshot",
      instruments: this.snapshot(),
      serverTime: Date.now(),
    });
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0) {
        this.idleTimer = setTimeout(() => this.stop(), this.cfg.IDLE_SHUTDOWN_SECONDS * 1000);
      }
    };
  }

  snapshot(): InstrumentSnapshot[] {
    return INSTRUMENT_IDS.map((id) => ({ ...this.snaps.get(id)! }));
  }

  stats() {
    return {
      running: this.running,
      listeners: this.listeners.size,
      mode: this.cfg.TWELVEDATA_MODE,
      twelveDataConfigured: Boolean(this.rest),
      transports: Object.fromEntries(this.transport),
      restPollSeconds: Number.isFinite(this.pollIntervalMs) ? Math.round(this.pollIntervalMs / 1000) : null,
      credits: this.limiter.stats(),
      cachedSeries: [...this.candles.keys()],
    };
  }

  // ---------- lifecycle ----------

  private shuttingDown = false;

  /**
   * On SIGTERM: end every SSE response (browsers reconnect to the next instance) and close
   * upstream sockets. Without this the process lingers, because SSE responses never finish.
   */
  shutdown() {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    log.info("shutting down", { listeners: this.listeners.size });
    const closers = [...this.listeners.values()];
    this.listeners.clear();
    closers.forEach((c) => c());
    this.stop();
  }

  private start() {
    if (this.running) return;
    this.running = true;
    log.info("starting upstream feeds", {
      mode: this.cfg.TWELVEDATA_MODE,
      btc: this.cfg.BTC_SOURCE,
    });

    if ([...this.sources.values()].includes("coinbase")) {
      this.coinbase = new CoinbaseTicker(this.cfg.COINBASE_WS_URL, this.cfg.COINBASE_PRODUCT, {
        onTick: (price, open24h, ts) => this.onPrice("BTCUSD", price, ts, open24h ?? undefined),
        onStatus: (up, reason) => {
          this.transport.set("BTCUSD", up ? "ws" : "none");
          if (!up) this.setState("BTCUSD", "disconnected", `Coinbase stream ${reason ?? "down"}; reconnecting`);
        },
      });
      this.coinbase.start();
    }

    const tdIds = this.tdIds();
    if (!this.rest || tdIds.length === 0) return;

    this.quoteTimer = setInterval(() => void this.refreshQuotes(), QUOTE_REFRESH_MS);
    // Quotes first: they tell us which markets are closed, so we don't spend credits polling them.
    void this.refreshQuotes().finally(() => {
      if (!this.running) return;
      const ids = this.tdIds();
      if (ids.length === 0) return;
      if (this.cfg.TWELVEDATA_MODE === "rest") this.useRest(ids, "REST mode");
      else this.startSocket(ids);
    });
  }

  private stop() {
    if (!this.running || this.listeners.size > 0) return;
    log.info("no viewers; closing upstream feeds");
    this.running = false;
    this.tdSocket?.stop();
    this.tdSocket = null;
    this.coinbase?.stop();
    this.coinbase = null;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.quoteTimer) clearInterval(this.quoteTimer);
    this.pollTimer = null;
    this.quoteTimer = null;
    for (const id of INSTRUMENT_IDS) {
      this.transport.set(id, "none");
      const s = this.snaps.get(id)!;
      if (s.state !== "unconfigured") s.state = "connecting";
    }
  }

  private tdIds() {
    return INSTRUMENT_IDS.filter((id) => this.sources.get(id) === "twelvedata" && !this.refused.has(id));
  }

  // ---------- Twelve Data ----------

  private startSocket(ids: InstrumentId[]) {
    const symbols = ids.map((id) => this.idToTdSymbol.get(id)!);
    this.tdSocket = new TwelveDataSocket(this.cfg.TWELVEDATA_WS_URL, this.cfg.TWELVEDATA_API_KEY!, symbols, {
      onPrice: (sym, price, ts) => {
        const id = this.tdSymbolToId.get(sym);
        if (id && this.transport.get(id) === "ws") this.onPrice(id, price, ts);
      },
      onSubscribed: (ok, failed) => {
        const okIds = ok.map((s) => this.tdSymbolToId.get(s)).filter((v): v is InstrumentId => !!v);
        const failedIds = failed.map((s) => this.tdSymbolToId.get(s)).filter((v): v is InstrumentId => !!v);
        for (const id of okIds) {
          this.transport.set(id, "ws");
          const s = this.snaps.get(id)!;
          s.staleAfterMs = WS_STALE_MS;
          this.recomputeState(id);
        }
        if (failedIds.length) {
          if (this.cfg.TWELVEDATA_MODE === "auto") this.useRest(failedIds, "plan has no WebSocket access");
          else
            for (const id of failedIds)
              this.setState(id, "unconfigured", "Twelve Data plan refused this symbol on WebSocket");
        }
      },
      onStatus: (up) => {
        if (up) return;
        for (const id of ids) {
          if (this.transport.get(id) === "ws") this.setState(id, "disconnected", "Twelve Data stream reconnecting");
        }
      },
      onRejected: (reason) => {
        log.warn("WebSocket refused", { reason });
        this.tdSocket?.stop();
        this.tdSocket = null;
        if (this.cfg.TWELVEDATA_MODE === "auto") this.useRest(ids, "WebSocket refused");
        else for (const id of ids) this.setState(id, "disconnected", `Twelve Data WebSocket refused: ${reason}`);
      },
    });
    this.tdSocket.start();
  }

  private useRest(ids: InstrumentId[], why: string) {
    for (const id of ids) this.transport.set(id, "rest");
    const restIds = INSTRUMENT_IDS.filter((id) => this.transport.get(id) === "rest");
    this.pollIntervalMs = pricePollIntervalMs(
      restIds.length,
      this.cfg.TWELVEDATA_CREDITS_PER_MINUTE,
      this.cfg.TWELVEDATA_CREDITS_PER_DAY,
      this.cfg.TWELVEDATA_MIN_POLL_SECONDS,
    );
    for (const id of restIds) {
      const s = this.snaps.get(id)!;
      s.staleAfterMs = Math.round(this.pollIntervalMs * 2.5);
      this.recomputeState(id);
    }
    log.info("REST polling", {
      why,
      symbols: restIds,
      everySeconds: Math.round(this.pollIntervalMs / 1000),
    });
    if (!this.pollTimer) this.pollTimer = setTimeout(() => void this.poll(), 0);
  }

  private async poll() {
    this.pollTimer = null;
    if (!this.running || !this.rest) return;
    const ids = INSTRUMENT_IDS.filter(
      (id) => this.transport.get(id) === "rest" && this.snaps.get(id)!.marketOpen !== false,
    );
    let next = this.pollIntervalMs;
    if (ids.length) {
      const syms = ids.map((id) => this.idToTdSymbol.get(id)!);
      try {
        const res = await this.rest.prices(syms);
        for (const [sym, v] of res) {
          const id = this.tdSymbolToId.get(sym)!;
          if (v instanceof Error) this.setState(id, "stale", v.message);
          else this.onPrice(id, v.price, Date.now());
        }
      } catch (e) {
        if (e instanceof BudgetExceededError) {
          next = Math.max(next, Number.isFinite(e.retryInMs) ? e.retryInMs : 15 * 60_000);
          log.warn("price poll skipped: credit budget", {
            retryInMs: e.retryInMs,
          });
        } else {
          log.warn("price poll failed", { error: String(e) });
          next = Math.min(next, 30_000);
        }
      }
    }
    if (this.running) this.pollTimer = setTimeout(() => void this.poll(), next);
  }

  private async refreshQuotes() {
    if (!this.rest) return;
    const ids = this.tdIds();
    const syms = ids.map((id) => this.idToTdSymbol.get(id)!);
    try {
      const res = await this.rest.quotes(syms);
      for (const [sym, q] of res) {
        const id = this.tdSymbolToId.get(sym)!;
        const s = this.snaps.get(id)!;
        if (q instanceof TwelveDataError && q.isPlanOrAuth) {
          this.refused.add(id);
          this.transport.set(id, "none");
          this.setState(id, "unconfigured", `Not available on this Twelve Data plan (${q.message})`);
          continue;
        }
        if (q instanceof Error) {
          s.message = q.message;
          this.broadcast(id);
          continue;
        }
        s.reference = q.previous_close ?? s.reference;
        if (q.is_market_open !== undefined) s.marketOpen = q.is_market_open;
        // Seed with the quote's close so closed markets still show their last price.
        if (s.price === null) {
          s.price = q.close;
          s.updatedAt = q.timestamp ? q.timestamp * 1000 : Date.now();
        }
        this.recomputeState(id);
      }
    } catch (e) {
      log.warn("quote refresh failed", { error: String(e) });
      // Retry sooner than the hourly cycle so cards aren't stuck without a reference price.
      setTimeout(() => void (this.running && this.refreshQuotes()), 5 * 60_000);
    }
  }

  // ---------- state ----------

  private onPrice(id: InstrumentId, price: number, ts: number, reference?: number) {
    const s = this.snaps.get(id)!;
    s.price = price;
    s.updatedAt = ts;
    if (reference !== undefined) s.reference = reference;
    if (this.transport.get(id) === "ws") s.marketOpen = true;
    s.message = undefined;
    this.recomputeState(id, false);
    for (const [key, entry] of this.candles) {
      if (!key.startsWith(`${id}:`)) continue;
      const tf = key.split(":")[1] as Timeframe;
      entry.candles = applyTick(entry.candles, price, ts, tfSeconds(tf));
    }
    this.broadcast(id);
  }

  private recomputeState(id: InstrumentId, emit = true) {
    const s = this.snaps.get(id)!;
    const t = this.transport.get(id);
    let state: FeedState;
    if ((this.sources.get(id) === "twelvedata" && !this.rest) || this.refused.has(id)) state = "unconfigured";
    else if (s.price === null) state = t === "none" ? s.state : "connecting";
    else if (s.marketOpen === false) state = "closed";
    else if (t === "ws") state = "live";
    else if (t === "rest") state = "delayed";
    else state = s.state === "disconnected" ? "disconnected" : "connecting";
    s.state = state;
    if (emit) this.broadcast(id);
  }

  private setState(id: InstrumentId, state: FeedState, message?: string) {
    const s = this.snaps.get(id)!;
    s.state = state;
    s.message = message;
    this.broadcast(id);
  }

  /** Coalesces bursts (Coinbase can tick many times a second) to at most 4 updates/s per symbol. */
  private broadcast(id: InstrumentId) {
    if (this.pendingBroadcast.has(id)) return;
    const wait = Math.max(0, (this.lastBroadcast.get(id) ?? 0) + BROADCAST_MIN_GAP_MS - Date.now());
    const send = () => {
      this.pendingBroadcast.delete(id);
      this.lastBroadcast.set(id, Date.now());
      const ev: StreamEvent = {
        type: "update",
        instrument: { ...this.snaps.get(id)! },
      };
      for (const fn of this.listeners.keys()) {
        try {
          fn(ev);
        } catch (e) {
          log.warn("listener failed", { error: String(e) });
        }
      }
    };
    if (wait === 0) send();
    else this.pendingBroadcast.set(id, setTimeout(send, wait));
  }

  // ---------- candles ----------

  async getCandles(id: InstrumentId, tf: Timeframe): Promise<CandlesResponse> {
    const key = `${id}:${tf}`;
    let entry = this.candles.get(key);
    const fresh = entry && !entry.error && Date.now() - entry.fetchedAt < CANDLE_TTL_MS[tf];
    if (!fresh) {
      if (!entry) {
        entry = { candles: [], fetchedAt: 0, source: "" };
        this.candles.set(key, entry);
      }
      entry.inflight ??= this.fetchCandles(id, tf, entry).finally(() => {
        entry!.inflight = undefined;
      });
      await entry.inflight;
    }
    const e = this.candles.get(key)!;
    const age = Date.now() - e.fetchedAt;
    return {
      id,
      tf,
      candles: e.candles,
      fetchedAt: e.fetchedAt,
      source: e.source,
      stale: Boolean(e.error) || age > CANDLE_TTL_MS[tf] * 2,
      error: e.error,
    };
  }

  private async fetchCandles(id: InstrumentId, tf: Timeframe, entry: CandleEntry) {
    try {
      if (this.sources.get(id) === "coinbase") {
        entry.candles = await coinbaseCandles(this.cfg.COINBASE_REST_URL, this.cfg.COINBASE_PRODUCT, tf);
        entry.source = "Coinbase";
      } else {
        if (!this.rest) throw new Error("Server has no Twelve Data API key");
        entry.candles = await this.rest.candles(this.idToTdSymbol.get(id)!, tf);
        entry.source = "Twelve Data";
      }
      entry.fetchedAt = Date.now();
      entry.error = undefined;
    } catch (e) {
      entry.error =
        e instanceof BudgetExceededError
          ? "Twelve Data credit budget used up; showing cached candles"
          : e instanceof Error
            ? e.message
            : String(e);
      log.warn("candle fetch failed", { id, tf, error: entry.error });
    }
  }
}

const g = globalThis as unknown as { __marketHub?: MarketHub };

/** One hub per server process, shared across route bundles and dev hot reloads. */
export function hub(): MarketHub {
  g.__marketHub ??= new MarketHub();
  return g.__marketHub;
}
