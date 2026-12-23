import "server-only";
import { applyTick, fold as foldCandles } from "@/lib/candles";
import { INSTRUMENT_IDS, isTimeframe, tfSeconds } from "@/lib/instruments";
import type {
  Candle,
  CandlesResponse,
  FeedState,
  InstrumentId,
  InstrumentSnapshot,
  StreamEvent,
  HistoryTf,
} from "@/lib/types";
import { cfdMarketOpen } from "@/lib/market-hours";
import { joinUrl } from "@/lib/url";
import { GateClosedError, RateGate } from "./alltick/gate";
import { AllTickRest } from "./alltick/rest";
import { AllTickSocket } from "./alltick/ws";
import {
  dayReference,
  extractTicks,
  fetchCandles as biquoteCandles,
  fetchLatest,
  fetchTick,
  resolveSymbol,
  tickTime,
  biquoteTick,
} from "./biquote/rest";
import { SignalRHub } from "./biquote/signalr";
import { coinbaseCandles, CoinbaseTicker } from "./coinbase";
import { CreditLimiter, pricePollIntervalMs } from "./credit-limiter";
import { env, type Env } from "./env";
import { logger } from "./log";
import { TwelveDataError } from "./twelvedata/parse";
import { BudgetExceededError, TwelveDataRest } from "./twelvedata/rest";
import { TwelveDataSocket } from "./twelvedata/ws";
import { reportCandleQuality, watchFeeds } from "./watch";

const log = logger("hub");

type Source = "twelvedata" | "coinbase" | "alltick" | "biquote";

const SOURCE_LABEL: Record<Source, string> = {
  twelvedata: "Twelve Data",
  coinbase: "Coinbase",
  alltick: "AllTick",
  biquote: "biquote",
};

const list = (v: string) =>
  v
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
/** ws: streamed; poll: real-time quotes fetched every second; rest: budgeted polling (delayed). */
type Transport = "ws" | "poll" | "rest" | "none";
type Listener = (ev: StreamEvent) => void;

interface CandleEntry {
  candles: Candle[];
  fetchedAt: number;
  source: string;
  error?: string;
  inflight?: Promise<void>;
}

const CANDLE_TTL_MS: Record<HistoryTf, number> = {
  "1d": 60 * 60_000,
  "4h": 30 * 60_000,
  "1m": 5 * 60_000,
  "5m": 10 * 60_000,
  "15m": 20 * 60_000,
  "1h": 60 * 60_000,
};
const QUOTE_REFRESH_MS = 60 * 60_000;
const WS_STALE_MS = 5 * 60_000;
const COINBASE_STALE_MS = 30_000;
/** AllTick ticks arrive several times a second while a market trades; a minute of silence is stale. */
const ALLTICK_STALE_MS = 60_000;
/** History from AllTick is refreshed rarely: live ticks keep the cached bars current between fetches. */
const ALLTICK_CANDLE_TTL_MS = 60 * 60_000;
const BROADCAST_MIN_GAP_MS = 100;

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
  private readonly atRest: AllTickRest | null;
  private readonly atGate: RateGate;
  /** Per instrument, the AllTick codes to try in order; and every such code back to its instrument. */
  private readonly atGroups = new Map<InstrumentId, string[]>();
  private readonly atCodeToId = new Map<string, InstrumentId>();
  private readonly atActive = new Map<InstrumentId, string>();
  /** Per instrument, the biquote names to try; and the one biquote actually quotes. */
  private readonly bqCandidates = new Map<InstrumentId, string[]>();
  private readonly bqSymbol = new Map<InstrumentId, string>();
  private readonly bqSymbolToId = new Map<string, InstrumentId>();

  private running = false;
  private tdSocket: TwelveDataSocket | null = null;
  private atSocket: AllTickSocket | null = null;
  private bqHub: SignalRHub | null = null;
  private bqTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * MetaTrader feeds often stamp times in the broker's zone. Learned from live quotes: how far
   * biquote's clock runs ahead of UTC, in whole hours (0 if its times are UTC).
   */
  private bqOffsetMs = 0;
  private readonly bqLastStream = new Map<InstrumentId, number>();
  private bqPollTimer: ReturnType<typeof setTimeout> | null = null;
  private bqSampleLogged = false;
  private atHoursTimer: ReturnType<typeof setInterval> | null = null;
  private atRefTimer: ReturnType<typeof setInterval> | null = null;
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
    this.atGate = new RateGate(cfg.ALLTICK_REST_MIN_GAP_SECONDS * 1000, cfg.ALLTICK_REST_PER_DAY);
    this.atRest = cfg.ALLTICK_TOKEN
      ? new AllTickRest(cfg.ALLTICK_REST_URL, cfg.ALLTICK_KLINE_PATH, cfg.ALLTICK_TOKEN, this.atGate)
      : null;
    const feedWanted = new Set(list(cfg.FEED_INSTRUMENTS));
    const atCodes: Record<InstrumentId, string> = {
      XAUUSD: cfg.ALLTICK_CODE_XAUUSD,
      BTCUSD: cfg.ALLTICK_CODE_BTCUSD,
      WTOIL: cfg.ALLTICK_CODE_WTOIL,
      USTEC: cfg.ALLTICK_CODE_USTEC,
    };
    const bqSyms: Record<InstrumentId, string> = {
      XAUUSD: cfg.BIQUOTE_SYMBOL_XAUUSD,
      BTCUSD: cfg.BIQUOTE_SYMBOL_BTCUSD,
      WTOIL: cfg.BIQUOTE_SYMBOL_WTOIL,
      USTEC: cfg.BIQUOTE_SYMBOL_USTEC,
    };
    for (const id of INSTRUMENT_IDS) {
      const source: Source = feedWanted.has(id) ? cfg.FEED_SOURCE : id === "BTCUSD" ? cfg.BTC_SOURCE : "twelvedata";
      if (source === "biquote") this.bqCandidates.set(id, list(bqSyms[id]));
      if (source === "alltick") {
        const group = list(atCodes[id]);
        this.atGroups.set(id, group);
        this.atActive.set(id, group[0]);
        for (const c of group) this.atCodeToId.set(c, id);
      }
      this.sources.set(id, source);
      if (source === "twelvedata") {
        this.tdSymbolToId.set(tdSym[id], id);
        this.idToTdSymbol.set(id, tdSym[id]);
      }
      this.transport.set(id, "none");
      const missingKey =
        source === "twelvedata" && !this.rest
          ? "Server has no Twelve Data API key"
          : source === "alltick" && !this.atRest
            ? "Server has no AllTick token"
            : undefined;
      if (missingKey) this.refused.add(id);
      this.snaps.set(id, {
        id,
        price: null,
        reference: null,
        referenceLabel: source === "coinbase" ? "24h" : source === "biquote" ? "today" : "prev close",
        updatedAt: null,
        marketOpen: source === "coinbase" ? true : null,
        state: missingKey ? "unconfigured" : "connecting",
        source: SOURCE_LABEL[source],
        staleAfterMs: source === "coinbase" ? COINBASE_STALE_MS : ALLTICK_STALE_MS,
        message: missingKey,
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
      allTickConfigured: Boolean(this.atRest),
      allTickCodes: Object.fromEntries(this.atActive),
      biquoteSymbols: Object.fromEntries(this.bqSymbol),
      biquoteStreamAgeSeconds: Object.fromEntries(
        [...this.bqSymbol.keys()].map((id) => [
          id,
          this.bqLastStream.has(id) ? Math.round((Date.now() - this.bqLastStream.get(id)!) / 1000) : null,
        ]),
      ),
      biquoteClockOffsetHours: this.bqOffsetMs / 3_600_000,
      allTickRest: this.atGate.stats(),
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

  private stopWatch: (() => void) | null = null;

  private start() {
    if (this.running) return;
    this.running = true;
    this.stopWatch = watchFeeds(
      () => this.snapshot(),
      (id) => this.sources.get(id) ?? "",
    );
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

    if (this.atIds().length) this.startAllTick();
    if (this.bqCandidates.size) void this.startBiquote();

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
    this.stopWatch?.();
    this.stopWatch = null;
    this.tdSocket?.stop();
    this.tdSocket = null;
    this.atSocket?.stop();
    this.atSocket = null;
    this.bqHub?.stop();
    this.bqHub = null;
    if (this.bqTimer) clearInterval(this.bqTimer);
    this.bqTimer = null;
    if (this.bqPollTimer) clearTimeout(this.bqPollTimer);
    this.bqPollTimer = null;
    if (this.atHoursTimer) clearInterval(this.atHoursTimer);
    if (this.atRefTimer) clearInterval(this.atRefTimer);
    this.atHoursTimer = null;
    this.atRefTimer = null;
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

  // ---------- biquote ----------

  private bqIds() {
    return [...this.bqCandidates.keys()].filter((id) => !this.refused.has(id));
  }

  private applyBiquoteTick(id: InstrumentId, raw: unknown, via: "stream" | "poll" | "quote") {
    const t = biquoteTick.safeParse(raw);
    if (!t.success) return;
    const viaStream = via === "stream";
    if (viaStream) this.bqLastStream.set(id, Date.now());
    // A polled quote that is fresh counts as live; once the stream delivers, it takes over.
    if (via === "poll" && !t.data.stale && this.transport.get(id) !== "ws") this.transport.set(id, "poll");
    const s = this.snaps.get(id)!;
    const ref = dayReference(t.data);
    if (ref !== null) s.reference = ref;
    if (t.data.marketState) s.marketOpen = t.data.marketState === "open";
    if (t.data.bid !== undefined && t.data.ask !== undefined && t.data.ask >= t.data.bid && t.data.bid > 0)
      s.spread = +(t.data.ask - t.data.bid).toFixed(6);
    if (via === "quote" && t.data.marketState === "open" && t.data.stale === false) {
      const ahead = tickTime(t.data) - Date.now();
      const offset = Math.abs(ahead) > 30 * 60_000 ? Math.round(ahead / 3_600_000) * 3_600_000 : 0;
      if (offset !== this.bqOffsetMs) log.info("biquote clock offset", { hours: offset / 3_600_000 });
      this.bqOffsetMs = offset;
    }
    // Streamed and polled ticks are stamped on arrival; quotes use their own time, corrected and never in the future.
    const ts = via !== "quote" ? Date.now() : Math.min(Date.now(), tickTime(t.data) - this.bqOffsetMs);
    // A REST quote must not roll back a newer streamed price.
    if (via === "quote" && s.updatedAt !== null && ts <= s.updatedAt) {
      this.recomputeState(id);
      return;
    }
    if (viaStream) this.transport.set(id, "ws");
    this.onPrice(id, t.data.mid, ts);
  }

  /** Find each instrument's biquote name, seed prices over REST, then stream over SignalR. */
  private async startBiquote() {
    const base = this.cfg.BIQUOTE_URL;
    const before = this.bqSymbol.size;
    await Promise.all(this.bqIds().map((id) => this.biquoteSymbol(id)));
    if (!this.running) return;
    const unresolved = this.bqIds().filter((id) => !this.bqSymbol.has(id));
    for (const id of unresolved)
      this.setState(id, "disconnected", `biquote quotes none of ${this.bqCandidates.get(id)!.join(", ")}; retrying`);
    // Names that failed may just mean biquote was down: try again in a minute.
    if (unresolved.length) setTimeout(() => void (this.running && this.startBiquote()), 60_000);
    if (this.bqHub && this.bqSymbol.size > before) void this.subscribeBiquote(this.bqHub);
    if (this.bqHub || this.bqSymbol.size === 0) return;

    const hubUrl = joinUrl(base, this.cfg.BIQUOTE_HUB_PATH).toString();
    this.bqHub = new SignalRHub(hubUrl, {
      onOpen: (hub) => void this.subscribeBiquote(hub),
      onMessage: (target, args) => {
        if (!this.bqSampleLogged) {
          // One sample, to make an unexpected message shape easy to diagnose from the logs.
          this.bqSampleLogged = true;
          log.info("biquote first stream message", { target, sample: JSON.stringify(args).slice(0, 400) });
        }
        const hint = typeof args[0] === "string" ? args[0] : undefined;
        for (const t of extractTicks(args, hint)) {
          const id = this.bqSymbolToId.get(t.symbol.toUpperCase());
          if (id) this.applyBiquoteTick(id, t, "stream");
        }
      },
      onStatus: (up, reason) => {
        if (up) return;
        for (const id of this.bqIds()) {
          if (this.transport.get(id) !== "ws") continue;
          this.bqLastStream.delete(id);
          this.transport.set(id, "none");
          this.setState(id, "disconnected", `biquote stream ${reason ?? "down"}; reconnecting`);
          for (const [key, entry] of this.candles) if (key.startsWith(`${id}:`)) entry.fetchedAt = 0;
        }
      },
    });
    this.bqHub.start();
    // If the stream is quiet for a symbol (blocked, or a message shape we don't read), poll quotes
    // every second instead; biquote allows 15,000 requests a minute, so this is well inside it.
    const poll = async () => {
      this.bqPollTimer = null;
      if (!this.running) return;
      const quiet = [...this.bqSymbol].filter(([id]) => Date.now() - (this.bqLastStream.get(id) ?? 0) > 5_000);
      if (quiet.length) {
        try {
          const ticks = await fetchLatest(
            base,
            quiet.map(([, sym]) => sym),
          );
          for (const t of ticks) {
            const id = this.bqSymbolToId.get(t.symbol.toUpperCase());
            if (id) this.applyBiquoteTick(id, t, "poll");
          }
        } catch (e) {
          log.debug("biquote poll failed", { error: String(e) });
        }
      }
      if (this.running) this.bqPollTimer = setTimeout(() => void poll(), this.cfg.BIQUOTE_POLL_MS);
    };
    this.bqPollTimer = setTimeout(() => void poll(), 3_000);
    // Market open/closed and the day's change come with quotes; refresh them now and then.
    this.bqTimer = setInterval(() => void this.refreshBiquoteQuotes(), 5 * 60_000);
  }

  private readonly bqResolving = new Map<InstrumentId, Promise<string | null>>();

  /** The biquote name for an instrument, looked up once (shared by the feed and candle requests). */
  private biquoteSymbol(id: InstrumentId): Promise<string | null> {
    const known = this.bqSymbol.get(id);
    if (known) return Promise.resolve(known);
    let p = this.bqResolving.get(id);
    if (!p) {
      p = resolveSymbol(this.cfg.BIQUOTE_URL, this.bqCandidates.get(id) ?? [])
        .then((found) => {
          if (!found) return null;
          this.bqSymbol.set(id, found.symbol);
          this.bqSymbolToId.set(found.symbol.toUpperCase(), id);
          this.applyBiquoteTick(id, found.tick, "quote");
          return found.symbol;
        })
        .finally(() => this.bqResolving.delete(id));
      this.bqResolving.set(id, p);
    }
    return p;
  }

  private async subscribeBiquote(hub: SignalRHub) {
    const symbols = [...this.bqSymbol.values()];
    // The docs show both an array and single names; try the array, then one call per name.
    const err = await hub.invoke("Subscribe", symbols);
    if (err) {
      log.warn("biquote array subscribe refused; subscribing one by one", { error: err });
      for (const sym of symbols) {
        const e = await hub.invoke("Subscribe", sym);
        if (e) log.warn("biquote subscribe refused", { sym, error: e });
      }
    }
    log.info("biquote subscribed", { symbols });
  }

  private async refreshBiquoteQuotes() {
    for (const [id, sym] of this.bqSymbol) {
      try {
        this.applyBiquoteTick(id, await fetchTick(this.cfg.BIQUOTE_URL, sym), "quote");
      } catch (e) {
        log.warn("biquote quote failed", { id, error: String(e) });
      }
    }
  }

  // ---------- AllTick ----------

  private atIds() {
    return [...this.atGroups.keys()].filter((id) => !this.refused.has(id));
  }

  private startAllTick() {
    const ids = this.atIds();
    const markHours = () => {
      const open = cfdMarketOpen(Date.now());
      for (const id of this.atIds()) {
        const s = this.snaps.get(id)!;
        // Crypto never closes; the rest follow CFD hours.
        const next = id === "BTCUSD" ? true : open;
        if (s.marketOpen !== next) {
          s.marketOpen = next;
          this.recomputeState(id);
        }
      }
    };
    markHours();
    this.atHoursTimer = setInterval(markHours, 30_000);

    this.atSocket = new AllTickSocket(
      this.cfg.ALLTICK_WS_URL,
      this.cfg.ALLTICK_TOKEN!,
      ids.map((id) => this.atGroups.get(id)!),
      {
        onTick: (code, price, ts) => {
          const id = this.atCodeToId.get(code);
          if (!id || this.atActive.get(id) !== code) return;
          this.transport.set(id, "ws");
          this.onPrice(id, price, ts);
        },
        onAccepted: (code) => {
          const id = this.atCodeToId.get(code);
          if (!id) return;
          this.atActive.set(id, code);
          this.transport.set(id, "ws");
          this.recomputeState(id);
        },
        onRefused: (code, reason) => {
          const id = this.atCodeToId.get(code);
          if (!id) return;
          const group = this.atGroups.get(id)!;
          const next = group[group.indexOf(code) + 1];
          log.warn("AllTick refused code", { id, code, reason, next });
          if (next) {
            this.atActive.set(id, next);
            return;
          }
          this.refused.add(id);
          this.transport.set(id, "none");
          this.setState(id, "unconfigured", `AllTick refused ${group.join(", ")} (${reason}). Set ALLTICK_CODE_${id}.`);
        },
        onStatus: (up, reason) => {
          for (const id of this.atIds()) {
            if (up) continue;
            this.transport.set(id, "none");
            this.setState(id, "disconnected", `AllTick stream ${reason ?? "down"}; reconnecting`);
            // Bars may have been missed while down; refetch history on next request.
            for (const [key, entry] of this.candles) if (key.startsWith(`${id}:`)) entry.fetchedAt = 0;
          }
        },
      },
    );
    this.atSocket.start();

    // Let the first chart load use the REST slots (one per 10s on the free plan) before these.
    setTimeout(() => void (this.running && this.refreshAllTickReferences()), 45_000);
    this.atRefTimer = setInterval(() => void this.refreshAllTickReferences(), QUOTE_REFRESH_MS);
  }

  /** Previous daily close for the change figure, and a last price to show before the first tick. */
  private async refreshAllTickReferences() {
    if (!this.atRest) return;
    for (const id of this.atIds()) {
      if (!this.running) return;
      const code = this.atActive.get(id)!;
      try {
        const days = await this.atRest.candles(code, "1d", 3);
        const s = this.snaps.get(id)!;
        const today = Math.floor(Date.now() / 864e5) * 86_400;
        // The last bar is today's (still forming) once the new trading day has started.
        const prev = days.filter((d) => d.time < today).at(-1);
        if (prev) s.reference = prev.close;
        const last = days.at(-1);
        if (s.price === null && last) {
          s.price = last.close;
          s.updatedAt = last.time * 1000;
        }
        this.recomputeState(id);
      } catch (e) {
        log.warn("AllTick daily bars failed", { id, code, error: String(e) });
      }
    }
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
          this.setState(id, "unconfigured", `Not on this Twelve Data plan: ${q.message}`);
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
    if (this.transport.get(id) === "ws" && this.sources.get(id) !== "biquote") s.marketOpen = true;
    s.message = undefined;
    this.recomputeState(id, false);
    for (const [key, entry] of this.candles) {
      if (!key.startsWith(`${id}:`)) continue;
      const tf = key.split(":")[1];
      // Ticks extend intraday bars only. Daily bars follow the provider's own day boundary and refresh on their TTL.
      if (!isTimeframe(tf)) continue;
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
    else if (t === "ws" || t === "poll") state = "live";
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

  async getCandles(id: InstrumentId, tf: HistoryTf): Promise<CandlesResponse> {
    const key = `${id}:${tf}`;
    let entry = this.candles.get(key);
    const ttl = this.sources.get(id) === "alltick" ? ALLTICK_CANDLE_TTL_MS : CANDLE_TTL_MS[tf];
    const fresh = entry && !entry.error && Date.now() - entry.fetchedAt < ttl;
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
      stale: Boolean(e.error) || age > ttl * 2,
      error: e.error,
    };
  }

  private async fetchCandles(id: InstrumentId, tf: HistoryTf, entry: CandleEntry) {
    try {
      if (this.sources.get(id) === "coinbase") {
        const raw = await coinbaseCandles(this.cfg.COINBASE_REST_URL, this.cfg.COINBASE_PRODUCT, tf);
        entry.candles = tf === "4h" ? foldCandles(raw, 14_400) : raw;
        entry.source = "Coinbase";
      } else if (this.sources.get(id) === "biquote") {
        const sym = await this.biquoteSymbol(id);
        if (!sym) throw new Error(`biquote quotes none of ${this.bqCandidates.get(id)!.join(", ")}`);
        const shift = Math.round(this.bqOffsetMs / 1000);
        entry.candles = (
          await biquoteCandles(this.cfg.BIQUOTE_URL, sym, tf, tf === "1h" ? 720 : tf === "1d" ? 400 : 300)
        ).map((c) => (shift ? { ...c, time: c.time - shift } : c));
        entry.source = "biquote";
      } else if (this.sources.get(id) === "alltick") {
        if (!this.atRest) throw new Error("Server has no AllTick token");
        entry.candles = await this.atRest.candles(this.atActive.get(id)!, tf, 300);
        entry.source = "AllTick";
      } else {
        if (!this.rest) throw new Error("Server has no Twelve Data API key");
        entry.candles = await this.rest.candles(this.idToTdSymbol.get(id)!, tf);
        entry.source = "Twelve Data";
      }
      entry.fetchedAt = Date.now();
      entry.error = undefined;
      reportCandleQuality(id, tf, entry.candles, entry.source);
    } catch (e) {
      entry.error =
        e instanceof BudgetExceededError
          ? "Twelve Data credit budget used up; showing cached candles"
          : e instanceof GateClosedError
            ? `${e.message}; showing cached candles`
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
