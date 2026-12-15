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
import { drawnOf, feedMode, NOTHING_DRAWN } from "@/lib/candles";
import type { Level } from "@/lib/strategies";
import type { Candle } from "@/lib/types";

const TONE: Record<Level["tone"], string> = {
  up: "#3ecf8e",
  down: "#f0626e",
  info: "#6ea8fe",
  amber: "#e6b450",
  muted: "#8d939c",
};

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
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const drawn = useRef(NOTHING_DRAWN);
  const hover = useRef(onHover);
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
        textColor: "#8d939c",
        fontFamily: "var(--font-inter), system-ui, sans-serif",
        fontSize: 11,
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: "#1a1d22" },
        horzLines: { color: "#1d2127" },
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
        vertLine: {
          color: "#8d939c",
          style: LineStyle.Dashed,
          labelBackgroundColor: "#2a3039",
        },
        horzLine: {
          color: "#8d939c",
          style: LineStyle.Dashed,
          labelBackgroundColor: "#2a3039",
        },
      },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: "#3ecf8e",
      downColor: "#f0626e",
      borderVisible: false,
      wickUpColor: "#3ecf8e",
      wickDownColor: "#f0626e",
      priceLineColor: "#6ea8fe",
      priceLineStyle: LineStyle.Dashed,
    });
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
        axisLabelTextColor: "#0e1013",
      }),
    );
  }, [levelsKey]);

  // Markers redraw only when the set of trades or the bars they sit on change.
  const markersKey = markers.map((m) => `${m.time}:${m.side}:${m.text}:${m.win}`).join("|");
  useEffect(() => {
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
  }, [markersKey, seriesKey]);

  return (
    <div
      ref={el}
      className={`${heightClass} w-full flex-1 transition-opacity ${dimmed ? "opacity-45" : ""}`}
      role="img"
      aria-label={label}
    />
  );
}
