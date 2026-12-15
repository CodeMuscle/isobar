"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMarketStream } from "@/hooks/market-stream";
import { useNow } from "@/hooks/use-now";
import { applyTick } from "@/lib/candles";
import { effectiveState } from "@/lib/freshness";
import type { Candle, CandlesResponse, FeedState, HistoryTf, InstrumentId, MarketsResponse } from "@/lib/types";

/** Every timeframe the pages can ask for. 30m and 4h are folded from 15m and 1h bars in the browser. */
export type AnyTf = HistoryTf | "30m" | "4h";

export const TF_SECONDS: Record<AnyTf, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};
const BASE: Record<AnyTf, HistoryTf> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "30m": "15m",
  "1h": "1h",
  "4h": "1h",
  "1d": "1d",
};
const REFRESH_MS: Record<HistoryTf, number> = {
  "1m": 2 * 60_000,
  "5m": 5 * 60_000,
  "15m": 10 * 60_000,
  "1h": 20 * 60_000,
  "1d": 30 * 60_000,
};

/** Groups bars into larger buckets aligned to UTC (4h buckets start at 00, 04, 08 … UTC). */
export function fold(c: Candle[], seconds: number): Candle[] {
  const out: Candle[] = [];
  for (const b of c) {
    const t = Math.floor(b.time / seconds) * seconds;
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
    } else out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out;
}

/** Daily bars open at the feed's own day boundary, so a tick extends the last bar for 24 hours after its open. */
function applyDaily(c: Candle[], price: number, at: number): Candle[] {
  const last = c[c.length - 1];
  const sec = Math.floor(at / 1000);
  if (sec < last.time) return c;
  if (sec < last.time + 86400) {
    const next = c.slice();
    next[next.length - 1] = { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price };
    return next;
  }
  const t = last.time + Math.floor((sec - last.time) / 86400) * 86400;
  return [...c, { time: t, open: price, high: price, low: price, close: price }];
}

export interface History {
  candles: Candle[];
  /** Data state: connecting until the first load, then the feed's state (stale if history failed). */
  state: FeedState;
  source: string;
  error: string | null;
  loaded: boolean;
}

/**
 * Candle history for one instrument and timeframe, refreshed on a timer and moved tick by tick
 * with the live stream, so every page reads the same prices as the overview.
 */
export function useHistory(id: InstrumentId, tf: AnyTf, live = true): History {
  const key = `${id}:${tf}`;
  const base = BASE[tf];
  const [data, setData] = useState<{
    key: string;
    resp: CandlesResponse | null;
    candles: Candle[];
    error: string | null;
  }>({ key: "", resp: null, candles: [], error: null });
  const { instruments, connected, clockSkewMs, onUpdate } = useMarketStream();
  const now = useNow();
  const lastApplied = useRef(0);

  useEffect(() => {
    const ac = new AbortController();
    const run = () =>
      fetch(`/api/candles?symbol=${id}&tf=${base}`, { cache: "no-store", signal: ac.signal })
        .then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const resp = (await r.json()) as CandlesResponse;
          lastApplied.current = 0;
          const candles = base === tf ? resp.candles : fold(resp.candles, TF_SECONDS[tf]);
          setData({ key, resp, candles, error: resp.error ?? null });
        })
        .catch((e: Error) => {
          if (e.name === "AbortError") return;
          setData((p) => ({
            ...(p.key === key ? p : { resp: null, candles: [] }),
            key,
            error: "Can't reach the app server",
          }));
        });
    void run();
    const t = setInterval(run, REFRESH_MS[base]);
    return () => {
      ac.abort();
      clearInterval(t);
    };
  }, [id, tf, base, key]);

  useEffect(() => {
    if (!live) return;
    return onUpdate((u) => {
      if (u.id !== id || u.price === null || u.updatedAt === null) return;
      if (!(u.state === "live" || u.state === "delayed")) return;
      if (u.updatedAt <= lastApplied.current) return;
      lastApplied.current = u.updatedAt;
      const price = u.price;
      const at = u.updatedAt;
      setData((s) =>
        s.key === key && s.candles.length
          ? {
              ...s,
              candles:
                tf === "1d" ? applyDaily(s.candles, price, at) : applyTick(s.candles, price, at, TF_SECONDS[tf], 2000),
            }
          : s,
      );
    });
  }, [onUpdate, id, tf, key, live]);

  const current = data.key === key;
  const resp = current ? data.resp : null;
  const feed = effectiveState(instruments[id], connected, now + clockSkewMs);
  let state: FeedState = feed;
  if (!resp) state = current && data.error ? "disconnected" : "connecting";
  else if (resp.candles.length === 0) state = feed === "unconfigured" ? "unconfigured" : "disconnected";
  else if (resp.stale && (feed === "live" || feed === "delayed")) state = "stale";
  return {
    candles: current ? data.candles : EMPTY,
    state,
    source: resp?.source ?? instruments[id]?.source ?? "",
    error: current ? data.error : null,
    loaded: Boolean(resp),
  };
}
const EMPTY: Candle[] = [];

/** Live price, day reference and feed state for one instrument. */
export function useLive(id: InstrumentId) {
  const { instruments, connected, clockSkewMs } = useMarketStream();
  const now = useNow();
  const snap = instruments[id];
  const state = effectiveState(snap, connected, now + clockSkewMs);
  return useMemo(
    () => ({
      snap,
      state,
      price: snap?.price ?? null,
      reference: snap?.reference ?? null,
      change: snap?.price != null && snap.reference ? snap.price - snap.reference : null,
      changePct: snap?.price != null && snap.reference ? ((snap.price - snap.reference) / snap.reference) * 100 : null,
    }),
    [snap, state],
  );
}

/** Dollar, yields, silver and S&P 500 from the server's markets endpoint, refreshed every 30 seconds. */
export function useMarkets() {
  const [data, setData] = useState<MarketsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    const run = () =>
      fetch("/api/markets", { cache: "no-store", signal: ac.signal })
        .then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          setData((await r.json()) as MarketsResponse);
          setError(null);
        })
        .catch((e: Error) => e.name !== "AbortError" && setError("Can't reach the app server"));
    void run();
    const t = setInterval(run, 30_000);
    return () => {
      ac.abort();
      clearInterval(t);
    };
  }, []);
  return { data, error };
}
