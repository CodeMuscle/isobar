"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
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

interface Props {
  candles: Candle[];
  decimals: number;
  /** Changes when symbol or timeframe changes, so the view refits. */
  seriesKey: string;
  onHover: (index: number | null) => void;
  dimmed: boolean;
  /** Strategy levels drawn as labelled horizontal lines. */
  levels?: Level[];
}

export function CandleChart({ candles, decimals, seriesKey, onHover, dimmed, levels = [] }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lastKey = useRef("");
  const lastLen = useRef(0);
  const hover = useRef(onHover);
  const data = useRef(candles);
  const lines = useRef<IPriceLine[]>([]);
  const levelsRef = useRef(levels);
  useEffect(() => {
    hover.current = onHover;
    data.current = candles;
    levelsRef.current = levels;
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
        fontFamily: "var(--font-jetbrains), monospace",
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
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      lastKey.current = "";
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
    // Full reset on new series or history reload; incremental update for live ticks.
    if (lastKey.current !== seriesKey || Math.abs(candles.length - lastLen.current) > 1 || candles.length === 0) {
      s.setData(mapped);
      if (lastKey.current !== seriesKey && candles.length) {
        chart.current?.timeScale().setVisibleLogicalRange({
          from: Math.max(0, candles.length - 96),
          to: candles.length + 4,
        });
      }
      lastKey.current = seriesKey;
    } else if (mapped.length) {
      s.update(mapped[mapped.length - 1]);
    }
    lastLen.current = candles.length;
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

  return (
    <div
      ref={el}
      className={`h-[460px] w-full flex-1 transition-opacity @max-[640px]:h-[320px] ${dimmed ? "opacity-45" : ""}`}
      role="img"
      aria-label="Candlestick chart"
    />
  );
}
