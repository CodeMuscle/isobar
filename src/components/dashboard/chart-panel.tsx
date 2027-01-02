"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMarketStream } from "@/hooks/market-stream";
import { useNow } from "@/hooks/use-now";
import { useDailyTrend, usePrevDay } from "@/hooks/use-prev-day";
import { OverlayToggles } from "@/components/shell/overlay-toggles";
import { useOverlays } from "@/hooks/use-overlays";
import { applyTick, cleanCandles } from "@/lib/candles";
import { GROUP_COLOR, groupsIn, levelGroup, type OverlayGroup } from "@/lib/chart-overlays";
import { formatNumber } from "@/lib/format";
import { effectiveState, isUsable } from "@/lib/freshness";
import { instrumentMeta, isTimeframe, TIMEFRAMES, tfSeconds } from "@/lib/instruments";
import { formatAge, formatIstTime } from "@/lib/time";
import type { Candle, CandlesResponse, FeedState, InstrumentId, Timeframe } from "@/lib/types";
import { runStrategies } from "@/lib/strategies";
import { CandleChart } from "./candle-chart";
import { StrategyPanel } from "./strategy-panel";
import { StatusChip } from "./status-chip";
import { Loading } from "@/components/shell/page";

const EMPTY: Candle[] = [];

async function fetchCandles(s: InstrumentId, t: Timeframe, signal: AbortSignal): Promise<CandlesResponse> {
  const res = await fetch(`/api/candles?symbol=${s}&tf=${t}`, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as CandlesResponse;
}
const REFRESH_MS: Record<Timeframe, number> = {
  "1m": 2 * 60_000,
  "5m": 5 * 60_000,
  "15m": 10 * 60_000,
  "1h": 20 * 60_000,
};

export function ChartPanel() {
  // Gold only: the four price cards cover the other markets.
  const sym: InstrumentId = "XAUUSD";
  const [tf, setTf] = useState<Timeframe>("5m");
  const key = `${sym}:${tf}`;
  // All series state is tagged with the selection it belongs to; a mismatch reads as "loading".
  const [series, setSeries] = useState<{
    key: string;
    resp: CandlesResponse | null;
    candles: Candle[];
    error: string | null;
  }>({ key: "", resp: null, candles: [], error: null });
  const [hoverState, setHover] = useState<{ key: string; i: number | null }>({
    key: "",
    i: null,
  });
  const current = series.key === key;
  const resp = current ? series.resp : null;
  const candles = current ? series.candles : EMPTY;
  const loadError = current ? series.error : null;
  const hover = hoverState.key === key ? hoverState.i : null;
  const { instruments, connected, clockSkewMs, onUpdate } = useMarketStream();
  const now = useNow();
  const meta = instrumentMeta(sym);
  const snap = instruments[sym];
  const feed = effectiveState(snap, connected, now + clockSkewMs);
  const lastApplied = useRef(0);

  useEffect(() => {
    const ac = new AbortController();
    const run = () =>
      fetchCandles(sym, tf, ac.signal)
        .then((data) => {
          lastApplied.current = 0;
          setSeries({ key, resp: data, candles: cleanCandles(data.candles), error: null });
        })
        .catch((e: Error) => {
          if (e.name === "AbortError") return;
          setSeries((prev) => ({
            ...(prev.key === key ? prev : { resp: null, candles: [] }),
            key,
            error: "Can't reach the app server",
          }));
        });
    void run();
    const t = setInterval(run, REFRESH_MS[tf]);
    return () => {
      ac.abort();
      clearInterval(t);
    };
  }, [sym, tf, key]);

  // Fold streamed prices into the last bar so the chart moves with the ticker.
  useEffect(
    () =>
      onUpdate((u) => {
        if (u.id !== sym || u.price === null || u.updatedAt === null) return;
        if (!(u.state === "live" || u.state === "delayed")) return;
        if (u.updatedAt <= lastApplied.current) return;
        lastApplied.current = u.updatedAt;
        const price = u.price;
        const at = u.updatedAt;
        setSeries((s) =>
          s.key === key && s.candles.length ? { ...s, candles: applyTick(s.candles, price, at, tfSeconds(tf)) } : s,
        );
      }),
    [onUpdate, sym, tf, key],
  );

  const prevDay = usePrevDay();

  const dailyTrend = useDailyTrend();
  const strat = useMemo(
    () => runStrategies({ candles, tf, decimals: meta.decimals, prevDay, dailyTrend }),
    [candles, tf, meta.decimals, prevDay, dailyTrend],
  );
  const overlays = useOverlays();
  const groups = groupsIn(strat.levels.map((l) => l.label));
  const shownLevels = strat.levels.filter((l) => overlays.isOn(levelGroup(l.label)));

  const shown = hover !== null ? candles[hover] : candles[candles.length - 1];
  const prevIdx = hover !== null ? hover - 1 : candles.length - 2;
  const prev = candles[Math.max(0, prevIdx)];

  let chartState: FeedState;
  let chartLabel: string | undefined;
  if (loadError) {
    chartState = "disconnected";
    chartLabel = loadError;
  } else if (!resp) chartState = "connecting";
  else if (resp.candles.length === 0) {
    chartState = feed === "unconfigured" ? "unconfigured" : "disconnected";
    chartLabel = "No candles";
  } else if (resp.stale) {
    chartState = "stale";
    chartLabel = `History ${formatAge(now - resp.fetchedAt)} old`;
  } else chartState = feed;

  const lastTick = snap?.updatedAt ?? null;
  return (
    <div className="flex flex-col gap-4">
      <Card aria-label="Live chart" className="flex flex-col" data-testid="live-chart">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <CardTitle className="text-foreground text-sm font-semibold">Live gold chart · XAUUSD</CardTitle>
          <span className="num text-muted-foreground text-xs" data-testid="last-tick">
            {lastTick && isUsable(feed)
              ? `Last tick ${formatIstTime(lastTick, true).replace(" ", `.${String(lastTick % 1000).padStart(3, "0")} `)} IST · ${snap?.source ?? ""}`
              : ""}
          </span>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <Tabs value={tf} onValueChange={(v) => isTimeframe(v) && setTf(v)}>
            <TabsList aria-label="Timeframe">
              {TIMEFRAMES.map((t) => (
                <TabsTrigger key={t.id} value={t.id}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="num text-muted-foreground flex flex-wrap gap-x-3.5 gap-y-1 text-xs" data-testid="ohlc">
            {shown && prev ? (
              <>
                {(["open", "high", "low", "close"] as const).map((k) => (
                  <span key={k}>
                    {k[0].toUpperCase()}{" "}
                    <b className="text-foreground font-medium">{formatNumber(shown[k], meta.decimals)}</b>
                  </span>
                ))}
                <span className={shown.close >= prev.close ? "text-up" : "text-down"}>
                  {shown.close >= prev.close ? "+" : "−"}
                  {formatNumber(Math.abs(shown.close - prev.close), meta.decimals)} (
                  {shown.close >= prev.close ? "+" : "−"}
                  {Math.abs(((shown.close - prev.close) / prev.close) * 100).toFixed(2)}
                  %)
                </span>
              </>
            ) : (
              <span>O H L C —</span>
            )}
          </div>
          <StatusChip state={chartState} label={chartLabel} className="ml-auto" />
        </div>
        <OverlayToggles
          className="mb-3"
          items={groups.map((g) => ({
            id: g.id,
            label: g.label,
            on: overlays.isOn(g.id),
            count: g.count,
            color: GROUP_COLOR[g.id],
          }))}
          onToggle={(id) => overlays.toggle(id as OverlayGroup)}
          onAll={(on) =>
            overlays.setAll(
              groups.map((g) => g.id),
              on,
            )
          }
        />
        <div className="relative flex min-h-[460px] flex-1 flex-col @max-[640px]:min-h-[320px]">
          <CandleChart
            candles={candles}
            decimals={meta.decimals}
            seriesKey={`${sym}:${tf}`}
            onHover={(i) => setHover({ key, i })}
            dimmed={!isUsable(chartState)}
            levels={shownLevels}
            alertSymbol={sym}
          />
          {candles.length === 0 && (
            <div className="text-muted-foreground absolute inset-0 grid place-items-center text-center text-sm">
              <div>
                {chartState === "connecting" ? (
                  <Loading label="Loading candles…" rows={4} className="w-64 max-w-[80vw]" />
                ) : (
                  <p className="text-foreground m-0 font-medium">No candle data</p>
                )}
                {resp?.error && <p className="m-0 mt-1 max-w-sm">{resp.error}</p>}
                {loadError && <p className="m-0 mt-1">{loadError}</p>}
              </div>
            </div>
          )}
          <span className="text-watermark pointer-events-none absolute top-2 left-3 text-[13px] font-semibold">
            {sym} · {TIMEFRAMES.find((t) => t.id === tf)!.label}
            {resp?.source ? ` · ${resp.source}` : ""}
          </span>
        </div>
      </Card>
      <StrategyPanel
        sym={sym}
        tf={tf}
        decimals={meta.decimals}
        setups={strat.setups}
        context={strat.context}
        usable={isUsable(chartState)}
        enoughData={candles.length >= 30}
      />
    </div>
  );
}
