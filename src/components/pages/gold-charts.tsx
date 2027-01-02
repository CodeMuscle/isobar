"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type SeriesType,
  type UTCTimestamp,
} from "lightweight-charts";
import { z } from "zod";
import { Chip, Page, PageHeader, Panel, Seg } from "@/components/shell/page";
import { LivePrice } from "@/components/shell/live-price";
import { AlertOverlay } from "@/components/trades/chart-alerts";
import { OverlayToggles } from "@/components/shell/overlay-toggles";
import { useChartColors } from "@/hooks/use-theme";
import { chartFont, type ChartColors } from "@/lib/theme";
import { StatusChip } from "@/components/dashboard/status-chip";
import {
  LiveTrades,
  MoveConfirm,
  TradeOverlay,
  useChartTrades,
  type ChartTrades,
} from "@/components/trades/chart-trades";
import { type AnyTf, useHistory } from "@/hooks/use-history";
import { localStore } from "@/hooks/use-local";
import { lastFinite, macd, sessionVwap, srLevels } from "@/lib/analysis";
import { drawnOf, feedMode, NOTHING_DRAWN } from "@/lib/candles";
import { formatNumber, signed } from "@/lib/format";
import { atr, ema, rsi } from "@/lib/strategies/indicators";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";

const TFS: { id: AnyTf; label: string }[] = [
  { id: "1m", label: "1m" },
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "30m", label: "30m" },
  { id: "1h", label: "1H" },
  { id: "4h", label: "4H" },
  { id: "1d", label: "1D" },
];
/** Each indicator's colour, by theme key: CSS variables for chips and text, resolved colours on the canvas. */
type Hue = "primary" | "amber" | "violet" | "up" | "muted" | "foreground";
const CSS_VAR: Record<Hue, string> = {
  primary: "var(--primary)",
  amber: "var(--amber)",
  violet: "var(--violet)",
  up: "var(--up)",
  muted: "var(--muted-foreground)",
  foreground: "var(--foreground)",
};
const IND = [
  { id: "ema20", label: "EMA 20", hue: "primary" },
  { id: "ema50", label: "EMA 50", hue: "amber" },
  { id: "ema200", label: "EMA 200", hue: "violet" },
  { id: "vwap", label: "VWAP", hue: "up" },
  { id: "sr", label: "Support & resistance", hue: "muted" },
  { id: "signals", label: "Buy/sell signals", hue: "foreground" },
  { id: "rsi", label: "RSI 14", hue: "primary" },
  { id: "macd", label: "MACD 12 26 9", hue: "amber" },
  { id: "atr", label: "ATR 14", hue: "muted" },
] as const satisfies readonly { id: string; label: string; hue: Hue }[];
type IndId = (typeof IND)[number]["id"];

const drawing = z.union([
  z.object({ kind: z.literal("h"), price: z.number() }),
  z.object({ kind: z.literal("t"), t1: z.number(), p1: z.number(), t2: z.number(), p2: z.number() }),
]);
type Drawing = z.infer<typeof drawing>;
const prefs = localStore(
  "isobar.gold-charts.v1",
  z.object({
    tf: z.string(),
    ind: z.array(z.string()),
    drawings: z.array(drawing),
    // Hides your trendlines and horizontal lines without deleting them.
    showDrawings: z.boolean().default(true),
  }),
  { tf: "15m", ind: ["ema20", "ema50", "ema200", "vwap", "sr", "signals", "rsi"], drawings: [], showDrawings: true },
);

const IST = 19_800;
const toChart = (t: number) => (t + IST) as UTCTimestamp;

interface Calc {
  e20: number[];
  e50: number[];
  e200: number[];
  vwap: number[];
  rsi: number[];
  macd: ReturnType<typeof macd>;
  atr: number[];
  crosses: { i: number; dir: "buy" | "sell" }[];
}

function calc(c: Candle[]): Calc {
  const cl = c.map((k) => k.close);
  const e20 = ema(cl, 20);
  const e50 = ema(cl, 50);
  const crosses: Calc["crosses"] = [];
  for (let i = 1; i < c.length; i++) {
    if (![e20[i], e50[i], e20[i - 1], e50[i - 1]].every(Number.isFinite)) continue;
    if (e20[i - 1] <= e50[i - 1] && e20[i] > e50[i]) crosses.push({ i, dir: "buy" });
    if (e20[i - 1] >= e50[i - 1] && e20[i] < e50[i]) crosses.push({ i, dir: "sell" });
  }
  return {
    e20,
    e50,
    e200: ema(cl, 200),
    vwap: sessionVwap(c),
    rsi: rsi(cl, 14),
    macd: macd(cl),
    atr: atr(c, 14),
    crosses,
  };
}

/** Outside charting sites, linked plainly (no referral codes). */
const CHART_SITES = [
  { name: "The Free Chart", href: "https://thefreechart.com/", note: "Free browser charts" },
  { name: "GoCharting", href: "https://gocharting.com/", note: "Charts with order flow tools; free tier" },
  { name: "LuxAlgo", href: "https://luxalgo.com/", note: "Indicator toolkit, mostly used on TradingView" },
  { name: "Trademuv", href: "https://trademuv.com/", note: "Charting site by an Indian developer" },
];

export function GoldCharts() {
  const colors = useChartColors();
  const [p, setP] = prefs.use();
  const tf = (TFS.some((t) => t.id === p.tf) ? p.tf : "15m") as AnyTf;
  const on = new Set(p.ind as IndId[]);
  const hist = useHistory("XAUUSD", tf);
  const c = hist.candles;
  const k = useMemo(() => calc(c), [c]);
  const [tool, setTool] = useState<"cur" | "tl" | "hl">("cur");
  const [hover, setHover] = useState<number | null>(null);
  const px = c.length ? c[c.length - 1].close : null;
  const sr = useMemo(() => (px === null ? [] : srLevels(c, px)), [c, px]);
  const ct = useChartTrades("XAUUSD");

  const i = hover ?? c.length - 1;
  const bar = c[i];
  const prev = c[i - 1];
  const toggle = (id: IndId) =>
    setP((x) => ({ ...x, ind: x.ind.includes(id) ? x.ind.filter((v) => v !== id) : [...x.ind, id] }));

  return (
    <Page>
      <PageHeader
        title="XAUUSD"
        subtitle="Gold vs US dollar"
        chip={<StatusChip state={hist.state} label={hist.source ? `${hist.source}` : undefined} />}
        aside={<LivePrice />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-6 @max-[1100px]:grid-cols-1">
        <section className="bg-card shadow-card min-w-0 rounded-xl border px-5 py-[18px] @max-[640px]:p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Seg label="Timeframe" value={tf} options={TFS} onChange={(v) => setP((x) => ({ ...x, tf: v }))} />
            <Seg
              label="Drawing tools"
              value={tool}
              options={[
                { id: "cur", label: "Cursor" },
                { id: "tl", label: "Trendline" },
                { id: "hl", label: "Horizontal" },
              ]}
              onChange={setTool}
            />
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground min-h-9 rounded-lg border px-3 text-[13px] pointer-coarse:min-h-10"
              onClick={() => setP((x) => ({ ...x, drawings: [] }))}
            >
              Clear
            </button>
          </div>
          <OverlayToggles
            className="mt-2.5"
            label="Indicators, lines and drawings"
            items={[
              ...IND.map((d) => ({ id: d.id as string, label: d.label, on: on.has(d.id), color: CSS_VAR[d.hue] })),
              {
                id: "drawings",
                label: "Your drawings",
                on: p.showDrawings,
                count: p.drawings.length,
                color: "var(--amber)",
              },
            ]}
            onToggle={(id) =>
              id === "drawings" ? setP((x) => ({ ...x, showDrawings: !x.showDrawings })) : toggle(id as IndId)
            }
            onAll={(all) => setP((x) => ({ ...x, ind: all ? IND.map((d) => d.id) : [], showDrawings: all }))}
          />
          <div className="num text-muted-foreground mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-live="off">
            {bar ? (
              <>
                <span>
                  {formatIstDay(bar.time * 1000)}, {formatIstTime(bar.time * 1000)} IST
                </span>
                <span>
                  O <b className="text-foreground font-normal">{formatNumber(bar.open)}</b>
                </span>
                <span>
                  H <b className="text-foreground font-normal">{formatNumber(bar.high)}</b>
                </span>
                <span>
                  L <b className="text-foreground font-normal">{formatNumber(bar.low)}</b>
                </span>
                <span>
                  C <b className="text-foreground font-normal">{formatNumber(bar.close)}</b>
                </span>
                {prev && (
                  <span className={bar.close >= prev.close ? "text-up" : "text-down"}>
                    {signed(bar.close - prev.close)} ({signed(((bar.close - prev.close) / prev.close) * 100)}%)
                  </span>
                )}
                {on.has("ema20") && Number.isFinite(k.e20[i]) && (
                  <span className="text-primary">EMA 20 {formatNumber(k.e20[i])}</span>
                )}
                {on.has("ema50") && Number.isFinite(k.e50[i]) && (
                  <span className="text-amber">EMA 50 {formatNumber(k.e50[i])}</span>
                )}
                {on.has("ema200") && Number.isFinite(k.e200[i]) && (
                  <span className="text-violet">EMA 200 {formatNumber(k.e200[i])}</span>
                )}
              </>
            ) : (
              <span>{hist.error ?? "Loading candles…"}</span>
            )}
          </div>
          <Chart
            colors={colors}
            candles={c}
            calc={k}
            on={on}
            sr={sr.map((s) => s.price)}
            seriesKey={tf}
            tool={tool}
            drawings={p.showDrawings ? p.drawings : []}
            onDraw={(d) => setP((x) => ({ ...x, showDrawings: true, drawings: [...x.drawings, d].slice(-40) }))}
            onHover={setHover}
            ct={ct}
          />
          <MoveConfirm ct={ct} />
          <p className="text-muted-foreground m-0 mt-2 text-xs">
            {tool === "tl"
              ? "Trendline: tap the chart at two points."
              : tool === "hl"
                ? "Horizontal: tap the chart at a price."
                : "Pinch or scroll to zoom and drag to pan. VWAP is time-weighted: the CFD feed sends no volume."}
          </p>
        </section>

        <aside className="grid content-start gap-6 @min-[700px]:@max-[1100px]:grid-cols-2" aria-label="Chart details">
          <LiveTrades ct={ct} className="@min-[700px]:@max-[1100px]:col-span-2" />
          <Panel title="Readings">
            <dl className="num m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
              {(
                [
                  ["Price", px],
                  ["EMA 20", lastFinite(k.e20)],
                  ["EMA 50", lastFinite(k.e50)],
                  ["EMA 200", lastFinite(k.e200)],
                  ["VWAP", lastFinite(k.vwap)],
                  ["RSI 14", lastFinite(k.rsi), 1],
                  ["ATR 14", lastFinite(k.atr)],
                ] as [string, number | null, number?][]
              ).map(([l, v, d]) => (
                <div key={l} className="contents">
                  <dt className="text-muted-foreground">{l}</dt>
                  <dd className="m-0 text-right">{v !== null && Number.isFinite(v) ? formatNumber(v, d ?? 2) : "—"}</dd>
                </div>
              ))}
              <dt className="text-muted-foreground">MACD</dt>
              <dd className="m-0 text-right">
                {Number.isFinite(lastFinite(k.macd.line))
                  ? `${formatNumber(lastFinite(k.macd.line))} / ${formatNumber(lastFinite(k.macd.hist))}`
                  : "—"}
              </dd>
              <dt className="text-muted-foreground">Trend</dt>
              <dd className="m-0 text-right">
                {Number.isFinite(lastFinite(k.e200))
                  ? `EMA 50 ${lastFinite(k.e50) >= lastFinite(k.e200) ? "above" : "below"} 200`
                  : "—"}
              </dd>
            </dl>
          </Panel>
          <Panel title="Signals" right={<Chip>EMA 20/50 cross</Chip>}>
            <ul className="m-0 grid list-none gap-2 p-0 text-[13px]">
              {k.crosses.length === 0 && <li className="text-muted-foreground">No crosses in view.</li>}
              {k.crosses
                .slice(-4)
                .reverse()
                .map((x) => (
                  <li key={x.i} className="flex items-center gap-2.5">
                    <Chip tone={x.dir === "buy" ? "up" : "down"}>{x.dir === "buy" ? "Buy" : "Sell"}</Chip>
                    <span className="text-muted-foreground min-w-0 flex-1 text-xs">
                      EMA 20 crossed {x.dir === "buy" ? "above" : "below"} 50 · {formatIstDay(c[x.i].time * 1000)},{" "}
                      {formatIstTime(c[x.i].time * 1000)}
                    </span>
                    <b className="num font-normal">{formatNumber(c[x.i].close)}</b>
                  </li>
                ))}
            </ul>
          </Panel>
          <Panel title="Support & resistance">
            <ul className="m-0 grid list-none gap-2 p-0 text-[13px]">
              {sr.length === 0 && <li className="text-muted-foreground">Not enough swings yet.</li>}
              {sr.map((s, n) => {
                const rIdx = sr.filter((x) => x.kind === "resistance").length - n;
                const label =
                  s.kind === "resistance" ? `R${rIdx}` : `S${n - sr.filter((x) => x.kind === "resistance").length + 1}`;
                return (
                  <li key={s.price} className="flex items-center gap-2.5">
                    <Chip tone={s.kind === "resistance" ? "down" : "up"}>{label}</Chip>
                    <span className="text-muted-foreground flex-1 text-xs">
                      {s.touches} touch{s.touches === 1 ? "" : "es"} ·{" "}
                      {px !== null ? formatNumber(Math.abs(s.price - px)) : "—"} away
                    </span>
                    <b className="num font-normal">{formatNumber(s.price)}</b>
                  </li>
                );
              })}
            </ul>
          </Panel>
          <Panel title="Drawings" right={<Chip>{p.drawings.length}</Chip>}>
            <p className="text-muted-foreground m-0 text-xs">
              Trendlines and horizontal lines stay on this device. Clear removes them all.
            </p>
          </Panel>
          <Panel title="Other chart sites">
            <ul className="m-0 grid list-none gap-2 p-0 text-[13px]" data-testid="chart-sites">
              {CHART_SITES.map((x) => (
                <li key={x.href} className="grid gap-0.5">
                  <a
                    href={x.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary inline-flex min-h-6 items-center justify-self-start underline-offset-2 hover:underline"
                  >
                    {x.name}
                  </a>
                  <span className="text-muted-foreground text-xs">{x.note}</span>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground m-0 mt-3 text-xs">
              Free alternatives to TradingView, opened in a new tab. Not checked by Isobar; the runner and backtests use
              Isobar&apos;s own data.
            </p>
          </Panel>
        </aside>
      </div>
    </Page>
  );
}

function Chart({
  colors: col,
  candles,
  calc: k,
  on,
  sr,
  seriesKey,
  tool,
  drawings,
  onDraw,
  onHover,
  ct,
}: {
  ct: ChartTrades;
  candles: Candle[];
  colors: ChartColors;
  calc: Calc;
  on: Set<IndId>;
  sr: number[];
  seriesKey: string;
  tool: "cur" | "tl" | "hl";
  drawings: Drawing[];
  onDraw: (d: Drawing) => void;
  onHover: (i: number | null) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const extra = useRef<Map<string, ISeriesApi<SeriesType>>>(new Map());
  const anchor = useRef<{ t: number; p: number } | null>(null);
  const live = useRef({ candles, tool, onDraw, onHover });
  useEffect(() => {
    live.current = { candles, tool, onDraw, onHover };
  });
  const panes = [on.has("rsi"), on.has("macd"), on.has("atr")];
  // The theme is part of the layout: switching it rebuilds the chart in the new colours.
  const layoutKey = `${seriesKey}|${[...on].sort().join(",")}|${col.text}`;

  // Build the chart and its panes; rebuilt when the indicator set or timeframe changes.
  useEffect(() => {
    if (!el.current) return;
    const ch = createChart(el.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: col.text,
        fontFamily: chartFont(),
        fontSize: 11,
        attributionLogo: true,
        panes: { separatorColor: col.separator },
      },
      grid: { vertLines: { color: col.grid }, horzLines: { color: col.gridAlt } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4 },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const m = ch.addSeries(CandlestickSeries, {
      upColor: col.up,
      downColor: col.down,
      borderVisible: false,
      wickUpColor: col.up,
      wickDownColor: col.down,
      priceLineColor: col.primary,
      priceLineStyle: LineStyle.Dashed,
    });
    const ex = new Map<string, ISeriesApi<SeriesType>>();
    const line = (id: string, color: string, pane = 0, width: 1 | 2 = 1) =>
      ex.set(
        id,
        ch.addSeries(
          LineSeries,
          { color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false },
          pane,
        ),
      );
    if (on.has("ema20")) line("ema20", col.primary);
    if (on.has("ema50")) line("ema50", col.amber);
    if (on.has("ema200")) line("ema200", col.violet);
    if (on.has("vwap")) line("vwap", col.up);
    let pane = 1;
    if (on.has("rsi")) {
      line("rsi", col.primary, pane);
      ex.get("rsi")!.createPriceLine({
        price: 70,
        color: col.strong,
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: false,
        title: "",
      });
      ex.get("rsi")!.createPriceLine({
        price: 30,
        color: col.strong,
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: false,
        title: "",
      });
      pane++;
    }
    if (on.has("macd")) {
      ex.set("macdh", ch.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane));
      line("macd", col.amber, pane);
      line("macds", col.primary, pane);
      pane++;
    }
    if (on.has("atr")) line("atr", col.muted, pane);
    const ps = ch.panes();
    for (let n = 1; n < ps.length; n++) ps[n].setHeight(90);

    ch.subscribeCrosshairMove((p) => {
      if (p.time === undefined || !p.point) return live.current.onHover(null);
      const t = (p.time as number) - IST;
      const i = live.current.candles.findIndex((x) => x.time === t);
      live.current.onHover(i >= 0 ? i : null);
    });
    const click = (p: MouseEventParams) => {
      const { tool: tl, onDraw: draw } = live.current;
      if (tl === "cur" || !p.point || p.time === undefined) return;
      const price = m.coordinateToPrice(p.point.y);
      if (price === null) return;
      const t = (p.time as number) - IST;
      if (tl === "hl") return draw({ kind: "h", price });
      if (!anchor.current) anchor.current = { t, p: price };
      else {
        const a = anchor.current;
        anchor.current = null;
        if (a.t !== t)
          draw(
            a.t < t
              ? { kind: "t", t1: a.t, p1: a.p, t2: t, p2: price }
              : { kind: "t", t1: t, p1: price, t2: a.t, p2: a.p },
          );
      }
    };
    ch.subscribeClick(click);
    chart.current = ch;
    main.current = m;
    extra.current = ex;
    return () => {
      ch.remove();
      chart.current = null;
      main.current = null;
      extra.current = new Map();
    };
  }, [layoutKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Data: every bar on load or reload, just the last one on live ticks.
  const drawn = useRef(NOTHING_DRAWN);
  useEffect(() => {
    const m = main.current;
    if (!m) return;
    const newLayout = drawn.current.key !== layoutKey;
    const lastTime = candles.length ? toChart(candles[candles.length - 1].time) : null;
    const pts = (v: number[]) =>
      candles.map((c, i) => ({ time: toChart(c.time), value: v[i] })).filter((x) => Number.isFinite(x.value));
    const draw = (full: boolean) => {
      const set = (id: string, data: { time: UTCTimestamp; value: number; color?: string }[]) => {
        const s = extra.current.get(id);
        if (!s) return;
        if (full) s.setData(data);
        // An indicator with no value on the newest bar has nothing to update.
        else if (data.length && data[data.length - 1].time === lastTime) s.update(data[data.length - 1]);
      };
      const bars = candles.map((c) => ({ ...c, time: toChart(c.time) }));
      if (full) m.setData(bars);
      else if (bars.length) m.update(bars[bars.length - 1]);
      set("ema20", pts(k.e20));
      set("ema50", pts(k.e50));
      set("ema200", pts(k.e200));
      set("vwap", pts(k.vwap));
      set("rsi", pts(k.rsi));
      set("macd", pts(k.macd.line));
      set("macds", pts(k.macd.signal));
      set(
        "macdh",
        candles
          .map((c, i) => ({
            time: toChart(c.time),
            value: k.macd.hist[i],
            color: k.macd.hist[i] >= 0 ? `${col.up}88` : `${col.down}88`,
          }))
          .filter((x) => Number.isFinite(x.value)),
      );
      set("atr", pts(k.atr));
    };
    const mode = feedMode(drawn.current, layoutKey, candles);
    try {
      draw(mode === "full");
    } catch {
      // Belt and braces: if the library still refuses a live update, redraw every bar instead.
      draw(true);
    }
    if (newLayout && candles.length) {
      chart.current
        ?.timeScale()
        .setVisibleLogicalRange({ from: Math.max(0, candles.length - 110), to: candles.length + 4 });
    }
    // Keep the layout unmarked until bars arrive, so the first load still sets the visible range.
    drawn.current = candles.length ? drawnOf(layoutKey, candles) : { ...NOTHING_DRAWN, key: "" };
  }, [candles, k, layoutKey, col.up, col.down]);

  // Signals as markers, S/R and drawings as lines.
  const markerKey = on.has("signals") ? k.crosses.map((x) => x.i).join(",") : "";
  const srKey = on.has("sr") ? sr.map((v) => v.toFixed(1)).join(",") : "";
  const drawKey = JSON.stringify(drawings);
  useEffect(() => {
    const m = main.current;
    const ch = chart.current;
    if (!m || !ch) return;
    const markers = createSeriesMarkers(
      m,
      on.has("signals")
        ? k.crosses
            .filter((x) => candles[x.i])
            .map((x) => ({
              time: toChart(candles[x.i].time),
              position: x.dir === "buy" ? ("belowBar" as const) : ("aboveBar" as const),
              shape: x.dir === "buy" ? ("arrowUp" as const) : ("arrowDown" as const),
              color: x.dir === "buy" ? col.up : col.down,
              text: x.dir === "buy" ? "Buy" : "Sell",
            }))
        : [],
    );
    const lines = [
      ...(on.has("sr") ? sr : []).map((price) =>
        m.createPriceLine({
          price,
          color: col.faint,
          lineStyle: LineStyle.Dotted,
          lineWidth: 1,
          axisLabelVisible: false,
          title: "",
        }),
      ),
      ...drawings
        .filter((d): d is Extract<Drawing, { kind: "h" }> => d.kind === "h")
        .map((d) =>
          m.createPriceLine({ price: d.price, color: col.amber, lineWidth: 1, axisLabelVisible: true, title: "" }),
        ),
    ];
    const trend = drawings
      .filter((d): d is Extract<Drawing, { kind: "t" }> => d.kind === "t")
      .map((d) => {
        const s = ch.addSeries(LineSeries, {
          color: col.amber,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        s.setData([
          { time: toChart(d.t1), value: d.p1 },
          { time: toChart(d.t2), value: d.p2 },
        ]);
        return s;
      });
    return () => {
      markers.detach();
      for (const l of lines) m.removePriceLine(l);
      for (const s of trend) chart.current?.removeSeries(s);
    };
  }, [markerKey, srKey, drawKey, layoutKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const paneCount = panes.filter(Boolean).length;
  return (
    <div
      className="relative mt-3 w-full"
      style={{ height: `clamp(320px, ${50 + paneCount * 8}vh, ${480 + paneCount * 95}px)` }}
    >
      <div
        ref={el}
        className={cn("h-full w-full", tool !== "cur" && "cursor-crosshair")}
        role="img"
        aria-label="XAUUSD candlestick chart with indicators"
      />
      <TradeOverlay chart={chart} series={main} version={layoutKey} ct={ct} />
      <AlertOverlay
        chart={chart}
        series={main}
        version={layoutKey}
        symbol="XAUUSD"
        price={candles.at(-1)?.close ?? null}
        decimals={2}
      />
    </div>
  );
}
