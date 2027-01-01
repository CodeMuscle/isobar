"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  LineStyle,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesType,
} from "lightweight-charts";
import { Chip, Empty, Panel, inputCls } from "@/components/shell/page";
import { openTradeDetail } from "@/hooks/use-chats";
import { useAccount } from "@/hooks/use-account";
import { useMarketStream } from "@/hooks/market-stream";
import { isServerTrade } from "@/hooks/use-server-runner";
import { closeHalf, editLevels, stopToBreakEven } from "@/hooks/use-trade-actions";
import { executeClose } from "@/hooks/use-trading";
import { useChartColors } from "@/hooks/use-theme";
import type { Position } from "@/lib/desk";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { halfLots, moveText, tradeLines, tradeView, type LineKind } from "@/lib/trade-view";
import type { ChartColors } from "@/lib/theme";
import type { InstrumentId } from "@/lib/types";
import { splitDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

type Field = "stop" | "target";
export interface PendingMove {
  id: string;
  field: Field;
  price: number;
}

/** Open trades on one symbol, the trade picked, and a stop or target move waiting for a confirm. */
export function useChartTrades(symbol: InstrumentId = "XAUUSD") {
  const { desk, prices, summary, now, ready } = useAccount();
  const { instruments } = useMarketStream();
  const trades = useMemo(
    () => desk.open.filter((p) => p.symbol === symbol).sort((a, b) => a.openedAt - b.openedAt),
    [desk.open, symbol],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [error, setError] = useState<string | null>(null);
  // With one trade open it is picked; a picked trade that has closed lets go.
  const selected = trades.some((t) => t.id === picked) ? picked : trades.length === 1 ? trades[0].id : null;
  const price = prices[symbol] ?? null;
  const live = pending && trades.some((t) => t.id === pending.id) ? pending : null;
  return {
    symbol,
    trades,
    ready,
    price,
    snap: instruments[symbol],
    equity: summary.equity,
    now,
    selected,
    select: (id: string | null) => setPicked(id),
    pending: live,
    error,
    propose: (m: PendingMove) => {
      setError(null);
      setPicked(m.id);
      setPending({ ...m, price: Math.round(m.price * 100) / 100 });
    },
    cancel: () => {
      setPending(null);
      setError(null);
    },
    confirm: () => {
      const t = live && trades.find((x) => x.id === live.id);
      if (!t || !live) return;
      const r = editLevels(
        t.id,
        live.field === "stop" ? live.price : t.stop,
        live.field === "target" ? live.price : t.target,
        price,
      );
      if (r.ok) setPending(null);
      else setError(r.error);
    },
  };
}
export type ChartTrades = ReturnType<typeof useChartTrades>;

const lineColor = (k: LineKind, c: ChartColors, side: 1 | -1) =>
  k === "stop" ? c.down : k === "target" || k === "tp" ? c.up : side > 0 ? c.primary : c.amber;

/**
 * Draws the open trades on a chart: each trade's entry, stop and target lines (and TP1 to TP3 for the picked
 * trade), a label on its entry with the live result, and handles on the picked trade's stop and target that drag
 * to a new price, waiting for a confirm. Mount it inside the chart's `relative` wrapper.
 */
export function TradeOverlay({
  chart,
  series,
  version,
  ct,
}: {
  chart: RefObject<IChartApi | null>;
  series: RefObject<ISeriesApi<SeriesType> | null>;
  /** Changes whenever the chart is rebuilt, so the lines are drawn again on the new one. */
  version: string;
  ct: ChartTrades;
}) {
  const colors = useChartColors();
  const box = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLElement>());
  const drag = useRef<{ key: string; moved: boolean } | null>(null);
  // The chart is built in its own effect, after this one's first run: draw again once it (or a rebuilt one) is there.
  const [built, setBuilt] = useState(0);
  const seen = useRef<ISeriesApi<SeriesType> | null>(null);
  const d = instrumentMeta(ct.symbol).decimals;

  // Price lines: redrawn when a level, the picked trade, the pending move or the theme changes.
  const linesKey = JSON.stringify([
    ct.trades.map((t) => [t.id, t.lots, t.entry, t.stop, t.target, t.tps, t.strategy]),
    ct.selected,
    ct.pending,
  ]);
  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const made: IPriceLine[] = [];
    for (const t of ct.trades) {
      const full = t.id === ct.selected;
      const faded = ct.selected !== null && !full;
      for (const l of tradeLines(t, full)) {
        const moving = ct.pending?.id === t.id && ct.pending.field === l.kind;
        const color = lineColor(l.kind, colors, t.side);
        // The picked trade's stop and target carry their name on the drag handle instead.
        const handled = full && (l.kind === "stop" || l.kind === "target");
        made.push(
          s.createPriceLine({
            price: l.price,
            title: handled || l.kind === "entry" ? "" : l.title,
            color: faded || moving ? `${color}66` : color,
            lineWidth: full && l.kind !== "tp" ? 2 : 1,
            lineStyle: l.kind === "tp" ? LineStyle.Dotted : l.kind === "entry" ? LineStyle.Solid : LineStyle.Dashed,
            axisLabelVisible: !faded,
            axisLabelColor: color,
            axisLabelTextColor: colors.onColor,
          }),
        );
      }
    }
    if (ct.pending) {
      const color = ct.pending.field === "stop" ? colors.down : colors.up;
      made.push(
        s.createPriceLine({
          price: ct.pending.price,
          title: ct.pending.field === "stop" ? "New SL" : "New TP",
          color,
          lineWidth: 2,
          lineStyle: LineStyle.LargeDashed,
          axisLabelVisible: true,
          axisLabelColor: color,
          axisLabelTextColor: colors.onColor,
        }),
      );
    }
    // Keep the picked trade's stop and target (and every entry) in view: the price scale widens to take them in.
    const picked = ct.trades.find((t) => t.id === ct.selected);
    const keepInView = [
      ...ct.trades.map((t) => t.entry),
      ...(picked ? [picked.stop, picked.target] : []),
      ...(ct.pending ? [ct.pending.price] : []),
    ].filter((v): v is number => v !== null && Number.isFinite(v));
    s.applyOptions({
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        const r = base();
        if (!r?.priceRange || !keepInView.length) return r;
        return {
          ...r,
          priceRange: {
            minValue: Math.min(r.priceRange.minValue, ...keepInView),
            maxValue: Math.max(r.priceRange.maxValue, ...keepInView),
          },
        };
      },
    });
    return () => {
      try {
        s.applyOptions({ autoscaleInfoProvider: undefined });
      } catch {
        // The chart was rebuilt.
      }
      for (const l of made) {
        try {
          s.removePriceLine(l);
        } catch {
          // The chart was rebuilt and took its lines with it.
        }
      }
    };
  }, [linesKey, version, colors, built]); // eslint-disable-line react-hooks/exhaustive-deps

  // Labels and handles follow their prices as the chart pans, zooms and rescales.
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
        // Entry labels at the same height stack downwards instead of covering each other.
        const placed: number[] = [];
        const els = [...nodes.current.values()]
          .map((el) => ({ el, y: s.priceToCoordinate(Number(el.dataset.price)) as number | null }))
          .sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
        for (const { el, y: y0 } of els) {
          let y = y0;
          if (y !== null && el.dataset.edge !== "right") {
            let at: number = y;
            for (const p of placed) if (Math.abs(at - p) < 24) at = p + 24;
            placed.push(at);
            y = at;
          }
          const show = y !== null && h > 0 && y >= 6 && y <= h - 6;
          el.style.transform = `translateY(${Math.round(y ?? 0)}px) translateY(-50%)`;
          el.style.visibility = show ? "visible" : "hidden";
          if (el.dataset.edge === "right") el.style.right = `${w + 6}px`;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [chart, series]);

  const keep = (key: string) => (el: HTMLElement | null) => {
    if (el) nodes.current.set(key, el);
    else nodes.current.delete(key);
  };

  const picked = ct.trades.find((t) => t.id === ct.selected) ?? null;
  const handles: { field: Field; price: number; label: string }[] = picked
    ? (["stop", "target"] as const).flatMap((field) => {
        const at = ct.pending?.id === picked.id && ct.pending.field === field ? ct.pending.price : picked[field];
        return at === null ? [] : [{ field, price: at, label: field === "stop" ? "SL" : "TP" }];
      })
    : [];

  return (
    <div ref={box} className="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-testid="trade-overlay">
      {ct.trades.map((t) => {
        const v = tradeView(t, ct.price);
        const on = t.id === ct.selected;
        return (
          <button
            key={t.id}
            type="button"
            ref={keep(`${t.id}:label`)}
            data-price={t.entry}
            data-testid="trade-label"
            onClick={() => ct.select(on ? null : t.id)}
            aria-pressed={on}
            aria-label={`${t.side > 0 ? "Buy" : "Sell"} ${t.lots.toFixed(2)} lot${t.strategy ? `, ${t.strategy}` : ""}${v.pnl !== null ? `, ${v.pnl >= 0 ? "up" : "down"} $${formatNumber(Math.abs(v.pnl), 2)}` : ""}. ${on ? "Picked" : "Pick it to manage it on the chart"}.`}
            className={cn(
              "num pointer-events-auto invisible absolute top-0 left-2 flex min-h-6 max-w-[calc(100%-6rem)] items-center gap-1.5 overflow-hidden rounded-md border px-2 py-1 text-[11px] leading-none whitespace-nowrap shadow-sm [&>span]:shrink-0",
              "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
              on ? "bg-card border-foreground/30" : "bg-card/85 opacity-90",
            )}
          >
            <span className={cn("font-sans font-medium", t.side > 0 ? "text-up" : "text-down")}>
              {t.side > 0 ? "BUY" : "SELL"}
            </span>
            <span>{t.lots.toFixed(2)}</span>
            {v.pnl !== null && (
              <span className={v.pnl >= 0 ? "text-up" : "text-down"}>
                {v.pnl >= 0 ? "+" : "−"}${formatNumber(Math.abs(v.pnl), 2)}
              </span>
            )}
            {v.r !== null && <span className="text-muted-foreground">{signedR(v.r)}</span>}
            {on && t.strategy && (
              <span className="text-muted-foreground min-w-0 !shrink truncate font-sans">{t.strategy}</span>
            )}
          </button>
        );
      })}
      {picked &&
        handles.map((h) => {
          const key = `${picked.id}:${h.field}`;
          const step = (big: boolean) => (big ? 1 : 0.1) * (h.field === "stop" ? -picked.side : picked.side);
          return (
            <button
              key={key}
              type="button"
              ref={keep(key)}
              data-price={h.price}
              data-edge="right"
              data-testid={`handle-${h.field}`}
              aria-label={`Move the ${h.field === "stop" ? "stop-loss" : "take-profit"}, now ${formatNumber(h.price, d)}. Drag it, or use the arrow keys, then confirm below the chart.`}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { key, moved: false };
              }}
              onPointerMove={(e) => {
                if (drag.current?.key !== key) return;
                const s = series.current;
                const r = box.current?.getBoundingClientRect();
                const raw = s && r ? s.coordinateToPrice(e.clientY - r.top) : null;
                if (raw === null) return;
                const p = Math.round(raw * 100) / 100;
                drag.current.moved = true;
                e.currentTarget.dataset.price = String(p);
                const v = e.currentTarget.querySelector("[data-v]");
                if (v) v.textContent = formatNumber(p, d);
              }}
              onPointerUp={(e) => {
                if (drag.current?.key !== key) return;
                const moved = drag.current.moved;
                drag.current = null;
                const p = Number(e.currentTarget.dataset.price);
                if (moved && Number.isFinite(p)) ct.propose({ id: picked.id, field: h.field, price: p });
              }}
              onPointerCancel={() => (drag.current = null)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const dir = e.key === "ArrowUp" ? 1 : -1;
                const base = ct.pending?.id === picked.id && ct.pending.field === h.field ? ct.pending.price : h.price;
                ct.propose({
                  id: picked.id,
                  field: h.field,
                  price: base + dir * Math.abs(step(e.shiftKey)),
                });
              }}
              className={cn(
                "num pointer-events-auto invisible absolute top-0 flex h-7 cursor-ns-resize touch-none items-center gap-1 rounded-md px-2 text-[11px] font-medium shadow-md select-none",
                "before:absolute before:-inset-x-2 before:-inset-y-2.5 before:content-['']",
                "focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none",
                h.field === "stop" ? "bg-down text-white" : "bg-up text-white",
              )}
            >
              <span aria-hidden>⇕</span>
              {h.label} <span data-v>{formatNumber(h.price, d)}</span>
            </button>
          );
        })}
    </div>
  );
}

const signedR = (r: number) => `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R`;
const money = (v: number) => `${v >= 0 ? "+" : "−"}$${formatNumber(Math.abs(v), 2)}`;
const usd = (v: number) => `$${formatNumber(v, 2)}`;
const dur = (ms: number) => {
  const x = splitDuration(Math.max(0, ms));
  return x.days ? `${x.days}d ${x.hours}h` : x.hours ? `${x.hours}h ${x.minutes}m` : `${x.minutes}m`;
};

/** The waiting move from a dragged handle: what it means, then Save or Cancel. */
export function MoveConfirm({ ct }: { ct: ChartTrades }) {
  const t = ct.pending && ct.trades.find((x) => x.id === ct.pending!.id);
  if (!ct.pending || !t) return null;
  const d = instrumentMeta(t.symbol).decimals;
  const from = t[ct.pending.field];
  const name = ct.pending.field === "stop" ? "stop-loss" : "take-profit";
  return (
    <div
      role="group"
      aria-label={`Confirm the new ${name}`}
      data-testid="move-confirm"
      className="bg-muted/50 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5 text-[13px]"
      onKeyDown={(e) => {
        if (e.key === "Escape") ct.cancel();
      }}
    >
      <p className="m-0 min-w-0 flex-1 basis-60">
        Move the {name} of {t.side > 0 ? "BUY" : "SELL"} {t.lots.toFixed(2)}
        {t.strategy ? ` (${t.strategy})` : ""} from{" "}
        <b className="num font-medium">{from === null ? "none" : formatNumber(from, d)}</b> to{" "}
        <b className="num font-medium">{formatNumber(ct.pending.price, d)}</b>
        <span className="text-muted-foreground num block text-xs">
          {moveText(t, ct.pending.field, ct.pending.price)}
        </span>
        {ct.error && (
          <span role="alert" className="text-down block text-xs">
            {ct.error}
          </span>
        )}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={ct.confirm}
          className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-[13px] font-medium"
        >
          Save
        </button>
        <button type="button" onClick={ct.cancel} className="min-h-10 rounded-lg border px-4 text-[13px]">
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The open trades beside the chart: live result, strategy and levels at a glance, and every way to manage them. */
export function LiveTrades({ ct, className }: { ct: ChartTrades; className?: string }) {
  const [closingAll, setClosingAll] = useState(false);
  const total = ct.trades.reduce((s, t) => s + (tradeView(t, ct.price).pnl ?? 0), 0);
  return (
    <Panel
      title="Live trades"
      className={className}
      right={
        ct.trades.length ? (
          <Chip tone={ct.price === null ? "muted" : total >= 0 ? "up" : "down"}>
            {ct.trades.length} open{ct.price !== null ? ` · ${money(total)}` : ""}
          </Chip>
        ) : undefined
      }
    >
      {!ct.ready ? (
        <p className="text-muted-foreground m-0 text-[13px]">Loading trades…</p>
      ) : ct.trades.length === 0 ? (
        <Empty>
          No open {ct.symbol === "XAUUSD" ? "gold" : ct.symbol} trades. The bot&apos;s and yours show here and on the
          chart.
        </Empty>
      ) : (
        <>
          <ul className="m-0 grid list-none gap-3 p-0" data-testid="live-trades">
            {ct.trades.map((t) => (
              <TradeCard key={t.id} t={t} ct={ct} />
            ))}
          </ul>
          {ct.trades.length > 1 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!closingAll ? (
                <button
                  type="button"
                  onClick={() => setClosingAll(true)}
                  disabled={ct.price === null}
                  className="text-down border-down/40 min-h-10 rounded-lg border px-3 text-[13px] disabled:opacity-40"
                >
                  Close all {ct.trades.length}
                </button>
              ) : (
                <>
                  <span className="text-[13px]">Close all {ct.trades.length} at the market?</span>
                  <button
                    type="button"
                    onClick={() => {
                      for (const t of ct.trades) executeClose(t, ct.snap, "manual");
                      setClosingAll(false);
                    }}
                    className="bg-down min-h-10 rounded-lg px-3 text-[13px] font-medium text-white"
                  >
                    Yes, close all
                  </button>
                  <button
                    type="button"
                    onClick={() => setClosingAll(false)}
                    className="min-h-10 rounded-lg border px-3 text-[13px]"
                  >
                    Keep them
                  </button>
                </>
              )}
            </div>
          )}
          <p className="text-muted-foreground m-0 mt-3 text-xs">
            Pick a trade, then drag its SL or TP handle on the chart, or change them here. Changes to the bot&apos;s
            trades reach the server runner too.
          </p>
        </>
      )}
    </Panel>
  );
}

function TradeCard({ t, ct }: { t: Position; ct: ChartTrades }) {
  const d = instrumentMeta(t.symbol).decimals;
  const v = tradeView(t, ct.price);
  const on = ct.selected === t.id;
  const [closing, setClosing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const bot = isServerTrade(t) ? "Bot · server" : t.origin === "strategy" || t.origin === "bot" ? "Bot" : null;
  const f = (x: number | null) => (x === null ? "None" : formatNumber(x, d));
  const run = (r: { ok: boolean; error?: string }) => setMsg(r.ok ? null : (r.error ?? "That didn't work."));

  return (
    <li
      data-testid="live-trade"
      data-selected={on || undefined}
      className={cn("@container rounded-lg border", on ? "border-foreground/30 bg-muted/30" : "")}
    >
      <button
        type="button"
        aria-expanded={on}
        onClick={() => ct.select(on ? null : t.id)}
        className="focus-visible:ring-ring grid w-full gap-1.5 rounded-lg px-3 py-2.5 text-left focus-visible:ring-2 focus-visible:outline-none"
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <Chip tone={t.side > 0 ? "up" : "down"}>{t.side > 0 ? "BUY" : "SELL"}</Chip>
          <span className="num text-[13px]">{t.lots.toFixed(2)} lot</span>
          {bot && <Chip>{bot}</Chip>}
          <span className="ml-auto flex items-baseline gap-2">
            <b
              className={cn("num text-[15px] font-medium", v.pnl === null ? "" : v.pnl >= 0 ? "text-up" : "text-down")}
            >
              {v.pnl === null ? "—" : money(v.pnl)}
            </b>
            {v.r !== null && <span className="num text-muted-foreground text-xs">{signedR(v.r)}</span>}
          </span>
        </span>
        <span className="text-foreground truncate text-[13px] font-medium">{t.strategy || "Manual trade"}</span>
        <span className="num text-muted-foreground grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs @min-[420px]:grid-cols-3">
          <span>Entry {formatNumber(t.entry, d)}</span>
          <span>Now {ct.price === null ? "—" : formatNumber(ct.price, d)}</span>
          <span>R:R {v.rr === null ? "—" : `1:${v.rr.toFixed(2)}`}</span>
          <span className={t.stop === null ? "text-down" : undefined}>
            SL {f(t.stop)}
            {v.toStop !== null && ` (${formatNumber(v.toStop, d)})`}
          </span>
          <span>
            TP {f(t.target)}
            {v.toTarget !== null && ` (${formatNumber(v.toTarget, d)})`}
          </span>
          <span>Open {dur(ct.now - t.openedAt)}</span>
          <span>
            Risk{" "}
            {v.risk === null ? "no stop" : `${usd(v.risk)} · ${((v.risk / Math.max(1, ct.equity)) * 100).toFixed(2)}%`}
          </span>
        </span>
        {v.tps && (
          <span className="flex flex-wrap gap-1" aria-label="Take-profit levels">
            {v.tps.map((x, i) => (
              <span
                key={i}
                className={cn(
                  "num rounded border px-1.5 py-px text-[11px]",
                  i < v.tpHit ? "border-up/40 text-up" : "text-muted-foreground",
                )}
              >
                TP{i + 1} {formatNumber(x, d)}
                {i < v.tpHit && <span aria-label=" reached"> ✓</span>}
              </span>
            ))}
          </span>
        )}
      </button>

      {on && (
        <div className="grid gap-2.5 border-t px-3 py-2.5" data-testid="trade-actions">
          {editing ? (
            <LevelsForm
              t={t}
              price={ct.price}
              onDone={(err) => {
                setMsg(err);
                if (!err) setEditing(false);
              }}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setEditing(true)} className={BTN2}>
                Edit SL / TP
              </button>
              {ct.price !== null && (ct.price - t.entry) * t.side > 0 && t.stop !== t.entry && (
                <button type="button" onClick={() => run(stopToBreakEven(t.id, ct.price))} className={BTN2}>
                  SL to break-even
                </button>
              )}
              {halfLots(t.lots) !== null && (
                <button
                  type="button"
                  disabled={ct.price === null}
                  onClick={() => run(closeHalf(t.id, ct.snap))}
                  className={BTN2}
                >
                  Close half
                </button>
              )}
              <button type="button" onClick={() => openTradeDetail(t.id)} className={BTN2}>
                Details
              </button>
              {!closing ? (
                <button
                  type="button"
                  disabled={ct.price === null}
                  onClick={() => setClosing(true)}
                  className={cn(BTN2, "text-down border-down/40")}
                >
                  Close
                </button>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const r = executeClose(t, ct.snap, "manual");
                      if (!r) setMsg("No live price to close at.");
                      setClosing(false);
                    }}
                    className="bg-down min-h-10 rounded-lg px-3 text-[13px] font-medium text-white"
                  >
                    Yes, close at {ct.price === null ? "—" : formatNumber(ct.price, d)}
                  </button>
                  <button type="button" onClick={() => setClosing(false)} className={BTN2}>
                    Keep it
                  </button>
                </span>
              )}
            </div>
          )}
          {msg && (
            <p role="alert" className="text-down m-0 text-xs">
              {msg}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

const BTN2 =
  "min-h-10 rounded-lg border px-3 text-[13px] disabled:opacity-40 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none";

function LevelsForm({
  t,
  price,
  onDone,
  onCancel,
}: {
  t: Position;
  price: number | null;
  onDone: (error: string | null) => void;
  onCancel: () => void;
}) {
  const [stop, setStop] = useState(t.stop !== null ? String(t.stop) : "");
  const [target, setTarget] = useState(t.target !== null ? String(t.target) : "");
  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const s = num(stop);
        const g = num(target);
        if ((s !== null && !Number.isFinite(s)) || (g !== null && !Number.isFinite(g)))
          return onDone("Enter numbers only.");
        const r = editLevels(t.id, s, g, price);
        onDone(r.ok ? null : r.error);
      }}
    >
      <label className="grid w-32 gap-1 text-xs">
        <span className="text-muted-foreground">Stop-loss</span>
        <input
          inputMode="decimal"
          className={inputCls}
          value={stop}
          onChange={(e) => setStop(e.target.value)}
          placeholder="None"
        />
      </label>
      <label className="grid w-32 gap-1 text-xs">
        <span className="text-muted-foreground">Take-profit</span>
        <input
          inputMode="decimal"
          className={inputCls}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="None"
        />
      </label>
      <button
        type="submit"
        className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-[13px] font-medium"
      >
        Save
      </button>
      <button type="button" onClick={onCancel} className={BTN2}>
        Cancel
      </button>
    </form>
  );
}
