"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesMarkersPluginApi,
  type Time,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { AlertOverlay, isAlertSymbol } from "@/components/trades/chart-alerts";
import { TradeOverlay, type ChartTrades } from "@/components/trades/chart-trades";
import { useChartColors } from "@/hooks/use-theme";
import { drawnOf, feedMode, NOTHING_DRAWN } from "@/lib/candles";
import { chartFont, type ChartColors } from "@/lib/theme";
import type { Level } from "@/lib/strategies";
import type { Candle } from "@/lib/types";

const toneOf = (c: ChartColors): Record<Level["tone"], string> => ({
  up: c.up,
  down: c.down,
  info: c.primary,
  amber: c.amber,
  muted: c.text,
});

/** Chart, crosshair and candle colours for a theme; applied at creation and whenever the theme changes. */
function themeOptions(c: ChartColors) {
  return {
    chart: {
      layout: { textColor: c.text },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.gridAlt } },
      crosshair: {
        vertLine: { color: c.crosshair, labelBackgroundColor: c.crosshairLabel },
        horzLine: { color: c.crosshair, labelBackgroundColor: c.crosshairLabel },
      },
    },
    candles: {
      upColor: c.up,
      downColor: c.down,
      wickUpColor: c.up,
      wickDownColor: c.down,
      priceLineColor: c.primary,
    },
  };
}

const IST_SHIFT = 19_800; // lightweight-charts renders UTC; shift so axis labels read as IST

/** A trade entry or exit drawn on its bar. `time` is a bar open time in epoch seconds. */
export interface ChartMarker {
  time: number;
  side: "buy" | "sell" | "exit";
  text: string;
  win?: boolean;
}

interface Props {
  candles: Candle[];
  decimals: number;
  /** Changes when symbol or timeframe changes, so the view refits. */
  seriesKey: string;
  onHover: (index: number | null) => void;
  dimmed: boolean;
  /** Strategy levels drawn as labelled horizontal lines. */
  levels?: Level[];
  /** Trade entries and exits, drawn as arrows and dots on their bars. */
  markers?: ChartMarker[];
  /** Tailwind height classes; defaults to the dashboard chart's height. */
  heightClass?: string;
  label?: string;
  /** Open trades to draw and manage on the chart (from useChartTrades). */
  trades?: ChartTrades;
  /** Show this symbol's price alerts on the chart, to set, move and remove there. */
  alertSymbol?: string;
}

export function CandleChart({
  candles,
  decimals,
  seriesKey,
  onHover,
  dimmed,
  levels = [],
  markers = [],
  heightClass = "h-[460px] @max-[640px]:h-[320px]",
  label = "Candlestick chart",
  trades,
  alertSymbol,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const drawn = useRef(NOTHING_DRAWN);
  const hover = useRef(onHover);
  const colors = useChartColors();
  const data = useRef(candles);
  const lines = useRef<IPriceLine[]>([]);
  const levelsRef = useRef(levels);
  const markersRef = useRef(markers);
  const markerApi = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  useEffect(() => {
    hover.current = onHover;
    data.current = candles;
    levelsRef.current = levels;
    markersRef.current = markers;
  });
  // Redraw only when a level actually moves (not on every tick).
  const levelsKey = levels.map((l) => `${l.label}@${l.price.toFixed(decimals)}`).join("|");

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        fontFamily: chartFont(),
        fontSize: 11,
        attributionLogo: true,
      },
      rightPriceScale: { borderVisible: false },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { style: LineStyle.Dashed },
        horzLine: { style: LineStyle.Dashed },
      },
    });
    // Colours come from the theme effect below, which runs right after this one.
    const s = c.addSeries(CandlestickSeries, { borderVisible: false, priceLineStyle: LineStyle.Dashed });
    c.subscribeCrosshairMove((p) => {
      if (p.time === undefined || !p.point) return hover.current(null);
      const t = (p.time as number) - IST_SHIFT;
      const i = data.current.findIndex((k) => k.time === t);
      hover.current(i >= 0 ? i : null);
    });
    chart.current = c;
    series.current = s;
    markerApi.current = createSeriesMarkers(s, []);
    return () => {
      markerApi.current?.detach();
      markerApi.current = null;
      c.remove();
      chart.current = null;
      series.current = null;
      drawn.current = NOTHING_DRAWN;
    };
  }, []);

  useEffect(() => {
    const o = themeOptions(colors);
    chart.current?.applyOptions(o.chart);
    series.current?.applyOptions(o.candles);
  }, [colors]);

  useEffect(() => {
    series.current?.applyOptions({
      priceFormat: {
        type: "price",
        precision: decimals,
        minMove: 1 / 10 ** decimals,
      },
    });
  }, [decimals]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const mapped = candles.map((k) => ({
      ...k,
      time: (k.time + IST_SHIFT) as UTCTimestamp,
    }));
    // Every bar on a new series or a history reload; just the last bar on live ticks.
    const newSeries = drawn.current.key !== seriesKey;
    let full = feedMode(drawn.current, seriesKey, candles) === "full";
    if (!full) {
      try {
        s.update(mapped[mapped.length - 1]);
      } catch {
        full = true; // the library refused the live update: redraw every bar instead
      }
    }
    if (full) {
      s.setData(mapped);
      if (newSeries && candles.length) {
        chart.current?.timeScale().setVisibleLogicalRange({
          from: Math.max(0, candles.length - 96),
          to: candles.length + 4,
        });
      }
    }
    drawn.current = candles.length ? drawnOf(seriesKey, candles) : NOTHING_DRAWN;
  }, [candles, seriesKey]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const TONE = toneOf(colors);
    for (const l of lines.current) s.removePriceLine(l);
    lines.current = levelsRef.current.map((l) =>
      s.createPriceLine({
        price: l.price,
        title: l.label,
        color: TONE[l.tone],
        lineWidth: 1,
        lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true,
        axisLabelColor: TONE[l.tone],
        axisLabelTextColor: colors.onColor,
      }),
    );
  }, [levelsKey, colors]);

  // Markers redraw only when the set of trades or the bars they sit on change.
  const markersKey = markers.map((m) => `${m.time}:${m.side}:${m.text}:${m.win}`).join("|");
  useEffect(() => {
    const TONE = toneOf(colors);
    markerApi.current?.setMarkers(
      [...markersRef.current]
        .sort((a, b) => a.time - b.time)
        .map((m) => ({
          time: (m.time + IST_SHIFT) as UTCTimestamp,
          position: m.side === "buy" ? ("belowBar" as const) : ("aboveBar" as const),
          shape:
            m.side === "buy" ? ("arrowUp" as const) : m.side === "sell" ? ("arrowDown" as const) : ("circle" as const),
          color:
            m.side === "buy"
              ? TONE.up
              : m.side === "sell"
                ? TONE.down
                : m.win === undefined
                  ? TONE.muted
                  : m.win
                    ? TONE.up
                    : TONE.down,
          text: m.text,
        })),
    );
  }, [markersKey, seriesKey, colors]);

  return (
    <div className={`${heightClass} relative w-full min-w-0 flex-1`}>
      <div
        ref={el}
        className={`h-full w-full transition-opacity ${dimmed ? "opacity-45" : ""}`}
        role="img"
        aria-label={label}
      />
      {trades && <TradeOverlay chart={chart} series={series} version={seriesKey} ct={trades} />}
      {alertSymbol && isAlertSymbol(alertSymbol) && (
        <AlertOverlay
          chart={chart}
          series={series}
          version={seriesKey}
          symbol={alertSymbol}
          price={candles.at(-1)?.close ?? null}
          decimals={decimals}
        />
      )}
    </div>
  );
}
