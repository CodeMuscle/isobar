"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type SeriesType } from "lightweight-charts";
import { addPriceAlert, alertDirection, movePriceAlert, priceAlertsStore, removePriceAlert } from "@/hooks/use-account";
import { useChartColors } from "@/hooks/use-theme";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Symbols a price alert can watch (the live feed's markets). */
export const ALERT_SYMBOLS = ["XAUUSD", "BTCUSD", "WTOIL", "USTEC"] as const;
export type AlertSymbol = (typeof ALERT_SYMBOLS)[number];
export const isAlertSymbol = (s: string): s is AlertSymbol => (ALERT_SYMBOLS as readonly string[]).includes(s);

const round = (p: number, d: number) => Math.round(p * 10 ** d) / 10 ** d;

/**
 * Price alerts on the chart: each waiting alert is an amber line with a handle at the right edge. Drag the
 * handle (or focus it and use the arrow keys) to move the level, × removes it, and **+ Alert** arms the
 * chart so the next tap sets one at that price. An alert only ever raises a notice; it never trades.
 */
export function AlertOverlay({
  chart,
  series,
  version,
  symbol,
  price,
  decimals,
}: {
  chart: RefObject<IChartApi | null>;
  series: RefObject<ISeriesApi<SeriesType> | null>;
  version: string;
  symbol: AlertSymbol;
  /** The price now, which decides whether a new or moved alert waits for a rise or a fall. */
  price: number | null;
  decimals: number;
}) {
  const colors = useChartColors();
  const [all] = priceAlertsStore.use();
  const alerts = all.filter((a) => a.symbol === symbol && !a.firedAt);
  const [armed, setArmed] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLElement>());
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; moved: boolean } | null>(null);
  const [built, setBuilt] = useState(0);
  const seen = useRef<ISeriesApi<SeriesType> | null>(null);
  const priceRef = useRef(price);
  useEffect(() => {
    priceRef.current = price;
  });
  const step = decimals >= 2 ? 0.1 : 1;

  // The lines, redrawn when an alert is added, moved or removed, or the theme changes.
  const linesKey = alerts.map((a) => `${a.id}@${a.price}:${a.direction}`).join("|");
  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const made: IPriceLine[] = alerts.map((a) =>
      s.createPriceLine({
        price: a.price,
        title: "",
        color: colors.amber,
        lineWidth: 1,
        lineStyle: LineStyle.SparseDotted,
        axisLabelVisible: true,
        axisLabelColor: colors.amber,
        axisLabelTextColor: colors.onColor,
      }),
    );
    return () => {
      for (const l of made) {
        try {
          s.removePriceLine(l);
        } catch {
          // The chart was rebuilt and took its lines with it.
        }
      }
    };
  }, [linesKey, version, colors, built]); // eslint-disable-line react-hooks/exhaustive-deps

  // Handles follow their prices as the chart pans, zooms and rescales.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const s = series.current;
      const c = chart.current;
      if (s !== seen.current) {
        seen.current = s;
        setBuilt((n) => n + 1);
      }
      if (s && c) {
        let h = 0;
        let w = 0;
        try {
          h = c.paneSize(0).height;
          w = c.priceScale("right").width();
        } catch {
          h = 0;
        }
        if (bar.current) bar.current.style.right = `${w + 8}px`;
        for (const el of nodes.current.values()) {
          const y = s.priceToCoordinate(Number(el.dataset.price)) as number | null;
          const show = y !== null && h > 0 && y >= 10 && y <= h - 10;
          el.style.transform = `translateY(${Math.round(y ?? 0)}px) translateY(-50%)`;
          el.style.visibility = show ? "visible" : "hidden";
          el.style.right = `${w + 64}px`;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [chart, series]);

  // Armed: the next tap on the chart sets an alert at that price.
  useEffect(() => {
    const c = chart.current;
    if (!armed || !c) return;
    const onClick = (p: { point?: { x: number; y: number } }) => {
      const s = series.current;
      const raw = p.point && s ? s.coordinateToPrice(p.point.y) : null;
      if (raw === null || !Number.isFinite(raw)) return;
      const level = round(raw, decimals);
      const now = priceRef.current;
      const direction = now === null ? "above" : alertDirection(level, now);
      addPriceAlert({ symbol, direction, price: level, origin: "manual" });
      setArmed(false);
      setNote(
        `Alert set: ${symbol} ${direction === "above" ? "rises to" : "falls to"} ${formatNumber(level, decimals)}.`,
      );
    };
    c.subscribeClick(onClick);
    return () => {
      try {
        c.unsubscribeClick(onClick);
      } catch {
        // The chart was rebuilt.
      }
    };
  }, [armed, chart, series, symbol, decimals, built]);

  useEffect(() => {
    if (!armed) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setArmed(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [armed]);

  const keep = (id: string) => (el: HTMLElement | null) => {
    if (el) nodes.current.set(id, el);
    else nodes.current.delete(id);
  };

  return (
    <div
      ref={box}
      className={cn("pointer-events-none absolute inset-0 z-10 overflow-hidden", armed && "cursor-crosshair")}
      data-testid="alert-overlay"
    >
      <div
        ref={bar}
        className="pointer-events-auto absolute top-2 right-2 flex max-w-[calc(100%-5rem)] flex-wrap items-center justify-end gap-1.5"
      >
        {(note || armed) && (
          <span role="status" className="bg-card/90 rounded-md border px-2 py-1 text-[11px] shadow-sm">
            {armed ? "Tap the chart at the price to watch · Esc cancels" : note}
          </span>
        )}
        <button
          type="button"
          aria-pressed={armed}
          data-testid="alert-arm"
          onClick={() => {
            setNote(null);
            setArmed((a) => !a);
          }}
          className={cn(
            "min-h-8 rounded-md border px-2.5 text-[12px] font-medium shadow-sm",
            "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
            armed ? "bg-amber text-black" : "bg-card/90 hover:bg-accent",
          )}
        >
          {armed ? "Cancel" : "+ Alert"}
        </button>
      </div>
      {alerts.map((a) => (
        <div
          key={a.id}
          ref={keep(a.id)}
          data-price={a.price}
          data-testid="alert-handle"
          className="pointer-events-auto invisible absolute top-0 flex items-center overflow-hidden rounded-md shadow-md"
        >
          <button
            type="button"
            aria-label={`Price alert when ${symbol} ${a.direction === "above" ? "rises to" : "falls to"} ${formatNumber(a.price, decimals)}. Drag it, or use the arrow keys, to move it.`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { id: a.id, moved: false };
            }}
            onPointerMove={(e) => {
              if (drag.current?.id !== a.id) return;
              const s = series.current;
              const r = box.current?.getBoundingClientRect();
              const raw = s && r ? s.coordinateToPrice(e.clientY - r.top) : null;
              if (raw === null) return;
              const p = round(raw, decimals);
              drag.current.moved = true;
              const wrap = e.currentTarget.parentElement;
              if (wrap) wrap.dataset.price = String(p);
              const v = e.currentTarget.querySelector("[data-v]");
              if (v) v.textContent = formatNumber(p, decimals);
            }}
            onPointerUp={(e) => {
              if (drag.current?.id !== a.id) return;
              const moved = drag.current.moved;
              drag.current = null;
              const p = Number(e.currentTarget.parentElement?.dataset.price);
              if (moved && Number.isFinite(p) && p > 0) {
                movePriceAlert(a.id, p, priceRef.current);
                setNote(`Alert moved to ${formatNumber(p, decimals)}.`);
              }
            }}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              const p = round(a.price + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1), decimals);
              if (p > 0) movePriceAlert(a.id, p, priceRef.current);
            }}
            className={cn(
              "num bg-amber relative flex h-7 cursor-ns-resize touch-none items-center gap-1 px-2 text-[11px] font-medium text-black select-none",
              "before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-['']",
              "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset",
            )}
          >
            <span aria-hidden>{a.direction === "above" ? "↑" : "↓"}</span>
            Alert <span data-v>{formatNumber(a.price, decimals)}</span>
          </button>
          <button
            type="button"
            aria-label={`Remove the alert at ${formatNumber(a.price, decimals)}`}
            data-testid="alert-remove"
            onClick={() => {
              removePriceAlert(a.id);
              setNote("Alert removed.");
            }}
            className="bg-amber/80 hover:bg-amber grid h-7 w-7 place-items-center border-l border-black/20 text-black focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="size-3.5 stroke-current"
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <path d="M7 7l10 10M17 7L7 17" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
