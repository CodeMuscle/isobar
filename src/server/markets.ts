import "server-only";
import type { Candle, ContextMarket, MarketId, MarketsResponse } from "@/lib/types";
import { env } from "./env";
import { logger } from "./log";
import { type BiquoteTick, dayReference, fetchCandles, fetchLatest, resolveSymbol, tickTime } from "./biquote/rest";

const log = logger("markets");

export const MARKETS: { id: MarketId; name: string }[] = [
  { id: "DXY", name: "US dollar index" },
  { id: "US10Y", name: "US 10-year yield" },
  { id: "US2Y", name: "US 2-year yield" },
  { id: "XAGUSD", name: "Silver" },
  { id: "US500", name: "S&P 500" },
];

const QUOTE_TTL_MS = 15_000;
const HOURLY_TTL_MS = 10 * 60_000;
const DAILY_TTL_MS = 60 * 60_000;
const RESOLVE_RETRY_MS = 60 * 60_000;

interface Entry {
  symbol: string | null;
  resolvedAt: number;
  tick: BiquoteTick | null;
  daily: Candle[];
  dailyAt: number;
  hourly: Candle[];
  hourlyAt: number;
  error?: string;
}

interface State {
  entries: Map<MarketId, Entry>;
  quotesAt: number;
  inflight?: Promise<void>;
}

const g = globalThis as unknown as { __markets?: State };
const state: State = (g.__markets ??= { entries: new Map(), quotesAt: 0 });

const candidates = (id: MarketId) =>
  (env()[`BIQUOTE_SYMBOL_${id}`] as string)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

async function refresh() {
  const base = env().BIQUOTE_URL;
  const now = Date.now();
  // Resolve names once, and retry the ones no feed quoted every hour.
  await Promise.all(
    MARKETS.map(async ({ id }) => {
      const e = state.entries.get(id);
      if (e && (e.symbol || now - e.resolvedAt < RESOLVE_RETRY_MS)) return;
      const r = await resolveSymbol(base, candidates(id)).catch(() => null);
      state.entries.set(id, {
        symbol: r?.symbol ?? null,
        resolvedAt: now,
        tick: r?.tick ?? null,
        daily: e?.daily ?? [],
        dailyAt: 0,
        hourly: e?.hourly ?? [],
        hourlyAt: 0,
        error: r ? undefined : `No free feed quotes ${candidates(id).join(", ")}`,
      });
    }),
  );
  const live = [...state.entries.entries()].filter(([, e]) => e.symbol);
  if (live.length && now - state.quotesAt > QUOTE_TTL_MS) {
    try {
      const ticks = await fetchLatest(
        base,
        live.map(([, e]) => e.symbol!),
      );
      for (const [, e] of live) e.tick = ticks.find((t) => t.symbol === e.symbol) ?? e.tick;
      state.quotesAt = now;
    } catch (err) {
      log.warn("context quotes failed", { error: String(err) });
    }
  }
  await Promise.all(
    live.map(async ([id, e]) => {
      try {
        if (now - e.dailyAt > DAILY_TTL_MS) {
          e.daily = await fetchCandles(base, e.symbol!, "1d", 260);
          e.dailyAt = now;
        }
        if (now - e.hourlyAt > HOURLY_TTL_MS) {
          e.hourly = await fetchCandles(base, e.symbol!, "1h", 240);
          e.hourlyAt = now;
        }
        e.error = undefined;
      } catch (err) {
        e.error = err instanceof Error ? err.message : String(err);
        log.warn("context candles failed", { id, error: e.error });
      }
    }),
  );
}

/** Dollar, yields, silver and stocks from biquote, cached on the server and shared by every visitor. */
export async function getMarkets(): Promise<MarketsResponse> {
  state.inflight ??= refresh().finally(() => {
    state.inflight = undefined;
  });
  await state.inflight;
  const markets: ContextMarket[] = MARKETS.map(({ id, name }) => {
    const e = state.entries.get(id);
    const t = e?.tick ?? null;
    return {
      id,
      name,
      symbol: e?.symbol ?? null,
      price: t?.mid ?? null,
      reference: t ? dayReference(t) : null,
      updatedAt: t ? tickTime(t) : null,
      daily: e?.daily ?? [],
      hourly: e?.hourly ?? [],
      error: e?.error,
    };
  });
  return { markets, source: "biquote", fetchedAt: Date.now() };
}
