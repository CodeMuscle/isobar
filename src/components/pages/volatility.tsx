"use client";

import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import {
  Chip,
  Empty,
  ErrorNote,
  Field,
  inputCls,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  Stat,
  StatGrid,
  Toggle,
} from "@/components/shell/page";
import { StatusChip } from "@/components/dashboard/status-chip";
import { LineChart } from "@/components/shell/line-chart";
import { useCalendar } from "@/hooks/use-calendar";
import { useHistory, useLive } from "@/hooks/use-history";
import { localStore } from "@/hooks/use-local";
import { useMarketStream } from "@/hooks/market-stream";
import { useNow } from "@/hooks/use-now";
import { hv, hvSeries, lastFinite, rangeByIstHour } from "@/lib/analysis";
import { formatNumber } from "@/lib/format";
import { atr } from "@/lib/strategies/indicators";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";

const filtersStore = localStore(
  "isobar.vol-filters.v1",
  z.object({
    maxSpread: z.number(),
    minAdrLeft: z.number(),
    newsBuffer: z.number(),
    avoidFast: z.boolean(),
    avoidHigh: z.boolean(),
    avoidLow: z.boolean(),
  }),
  { maxSpread: 0.35, minAdrLeft: 25, newsBuffer: 30, avoidFast: true, avoidHigh: false, avoidLow: false },
);
const f2 = (v: number) => formatNumber(v, 2);
const usd = (v: number) => `$${f2(v)}`;

interface Tick {
  t: number;
  p: number;
  s: number | null;
}

/** Live XAUUSD ticks seen since the page opened, kept for 15 minutes. */
function useTicks() {
  const { onUpdate } = useMarketStream();
  const [ticks, setTicks] = useState<Tick[]>([]);
  useEffect(
    () =>
      onUpdate((u) => {
        if (u.id !== "XAUUSD" || u.price === null || u.updatedAt === null) return;
        const tick = { t: u.updatedAt, p: u.price, s: u.spread ?? null };
        setTicks((a) => {
          if (a.length && a[a.length - 1].t >= tick.t) return a;
          const cut = tick.t - 15 * 60_000;
          const keep = a[0] && a[0].t < cut ? a.filter((x) => x.t >= cut) : a;
          return [...keep, tick];
        });
      }),
    [onUpdate],
  );
  return ticks;
}

export function Volatility() {
  const now = useNow();
  const live = useLive("XAUUSD");
  const d1 = useHistory("XAUUSD", "1d");
  const h1 = useHistory("XAUUSD", "1h", false);
  const m1 = useHistory("XAUUSD", "1m", false);
  const cal = useCalendar();
  const ticks = useTicks();
  const [f, setF] = filtersStore.use();

  const daily = useMemo(() => {
    const d = d1.candles;
    if (d.length < 25) return null;
    const done = d.slice(0, -1);
    const ranges = done.map((k) => k.high - k.low);
    const adr = ranges.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, ranges.length);
    const tr = atr(d, 1);
    const tr5 = tr.slice(-6, -1).reduce((a, b) => a + b, 0) / 5;
    const tr20 = tr.slice(-21, -1).reduce((a, b) => a + b, 0) / 20;
    const closes = done.map((k) => k.close);
    const hvs = hvSeries(closes.slice(-260), 20).slice(-200);
    const hv20 = hv(closes, 20);
    const valid = hvs.filter((v): v is number => v !== null);
    const pctile = hv20 !== null && valid.length ? valid.filter((v) => v < hv20).length / valid.length : null;
    return {
      atrD: lastFinite(atr(d, 14)),
      adr,
      ratio: tr20 ? tr5 / tr20 : 1,
      hv10: hv(closes, 10),
      hv20,
      hv50: hv(closes, 50),
      hvs,
      hvT: done.slice(-hvs.length).map((k) => k.time),
      pctile,
      bars: done.slice(-30) as Candle[],
    };
  }, [d1.candles]);

  const hourly = useMemo(() => {
    if (h1.candles.length < 30) return null;
    return { atrH: lastFinite(atr(h1.candles, 14)), byHour: rangeByIstHour(h1.candles.slice(-24 * 20)) };
  }, [h1.candles]);
  const usualMinute = useMemo(() => {
    const c = m1.candles.slice(-120, -1);
    return c.length ? c.reduce((a, k) => a + (k.high - k.low), 0) / c.length : null;
  }, [m1.candles]);

  const today = d1.candles[d1.candles.length - 1];
  const todayRange = today ? today.high - today.low : null;
  const used = daily && todayRange !== null ? todayRange / daily.adr : null;
  const leftPct = used !== null ? Math.max(0, 1 - used) * 100 : null;
  const level = daily?.pctile == null ? null : daily.pctile < 0.3 ? "Low" : daily.pctile > 0.7 ? "High" : "Normal";

  const last2 = ticks.filter((x) => x.t >= now - 120_000);
  const spreads = last2.map((x) => x.s).filter((v): v is number => v !== null);
  const spreadNow = live.snap?.spread ?? null;
  const spreadAvg = spreads.length ? spreads.reduce((a, b) => a + b, 0) / spreads.length : null;
  const spreadHi = spreads.length ? Math.max(...spreads) : null;
  const lastMin = ticks.filter((x) => x.t >= now - 60_000).map((x) => x.p);
  const minRange = lastMin.length > 1 ? Math.max(...lastMin) - Math.min(...lastMin) : null;
  const minX = minRange !== null && usualMinute ? minRange / usualMinute : null;
  const watched = ticks.length ? now - ticks[0].t : 0;
  const curHour = h1.candles[h1.candles.length - 1];
  const hourIst = new Date(now + 19_800_000).getUTCHours();
  const hourAvg = hourly?.byHour[hourIst] ?? null;
  const hourRange = curHour && now - curHour.time * 1000 < 3_600_000 ? curHour.high - curHour.low : null;
  const hourX = hourRange !== null && hourAvg ? hourRange / hourAvg : null;
  const spreadX = spreadNow !== null && spreadAvg ? spreadNow / spreadAvg : null;
  const fast =
    (minX !== null && watched > 60_000 && minX >= 2.5) ||
    (hourX !== null && hourX >= 2) ||
    (spreadX !== null && spreadX >= 2.5);

  const nextNews = (cal.data?.events ?? [])
    .filter((e) => e.impact === "high" && e.currency === "USD" && e.time > now)
    .sort((a, b) => a.time - b.time)[0];
  const issues: { avoid: boolean; text: string }[] = [];
  if (spreadNow !== null && spreadNow > f.maxSpread)
    issues.push({ avoid: true, text: `Spread ${usd(spreadNow)} is above your ${usd(f.maxSpread)} limit.` });
  if (leftPct !== null && leftPct < f.minAdrLeft)
    issues.push({
      avoid: false,
      text:
        leftPct <= 0
          ? "Today has already moved more than the average daily range."
          : `Only ${Math.round(leftPct)}% of the average daily range is left, under your ${f.minAdrLeft}%.`,
    });
  if (nextNews && nextNews.time - now <= f.newsBuffer * 60_000)
    issues.push({
      avoid: true,
      text: `${nextNews.title} at ${formatIstTime(nextNews.time)} IST, inside your ${f.newsBuffer}-minute news buffer.`,
    });
  if (f.avoidFast && fast) issues.push({ avoid: true, text: "The market is moving fast." });
  if (level === "High") issues.push({ avoid: f.avoidHigh, text: "Volatility is high, so stops get hit more easily." });
  if (level === "Low") issues.push({ avoid: f.avoidLow, text: "Volatility is low, so moves may not reach targets." });
  const verdict = !live.price
    ? null
    : issues.some((i) => i.avoid)
      ? "Avoid"
      : issues.length
        ? "Trade with caution"
        : "Clear to trade";

  const chip = <StatusChip state={live.state} label={live.state === "live" ? live.snap?.source : undefined} />;
  return (
    <Page>
      <PageHeader title="Volatility monitor" subtitle="XAUUSD · ranges, spread and market speed" chip={chip} />
      <StatGrid>
        <Stat
          label="ATR 14 · daily"
          value={daily ? usd(daily.atrD) : "—"}
          sub={hourly ? `Hourly ATR 14 ${usd(hourly.atrH)}` : "Loading hourly candles"}
        />
        <Stat
          label="Average daily range · 20 days"
          value={daily ? usd(daily.adr) : "—"}
          sub="High to low, completed days"
        />
        <Stat
          label="Today's range"
          value={todayRange !== null ? usd(todayRange) : "—"}
          tone={used !== null && used > 1 ? "amber" : undefined}
          sub={
            used !== null && daily
              ? `${Math.round(used * 100)}% of ADR used · ${used >= 1 ? "past the average" : `${usd(daily.adr - todayRange!)} left`}`
              : undefined
          }
        />
        <Stat
          label="Expansion or contraction"
          value={!daily ? "—" : daily.ratio > 1.2 ? "Expanding" : daily.ratio < 0.8 ? "Contracting" : "Steady"}
          tone={daily && daily.ratio > 1.2 ? "amber" : undefined}
          sub={daily ? `5-day true range is ${daily.ratio.toFixed(2)}× the 20-day` : undefined}
        />
      </StatGrid>

      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
        <Panel title="Daily range against ADR · last 30 days">
          {daily ? (
            <RangeBars bars={daily.bars} adr={daily.adr} />
          ) : d1.error ? (
            <ErrorNote>{d1.error}</ErrorNote>
          ) : (
            <Loading label="Loading daily candles…" rows={5} />
          )}
        </Panel>
        <div className="grid content-start gap-4 @min-[640px]:@max-[1000px]:grid-cols-2">
          <Panel title="Volatility level">
            <b
              className={cn(
                "block text-xl font-semibold",
                level === "High" ? "text-down" : level === "Low" ? "text-primary" : "",
              )}
            >
              {level ? `${level} volatility` : "—"}
            </b>
            <div className="mt-2 grid grid-cols-3 gap-1 text-center text-[11px]">
              {(["Low", "Normal", "High"] as const).map((l) => (
                <span
                  key={l}
                  className={cn(
                    "rounded-md border py-1",
                    l === level ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground",
                  )}
                >
                  {l}
                </span>
              ))}
            </div>
            <Note>
              {daily?.pctile != null
                ? `20-day historical volatility is higher than on ${Math.round(daily.pctile * 100)}% of the last ${daily.hvs.filter((v) => v !== null).length} days. Below 30% counts as low, above 70% as high.`
                : "Needs more daily history."}
            </Note>
          </Panel>
          <Panel title="Historical volatility">
            <div className="num grid grid-cols-3 gap-2 text-xs">
              {(
                [
                  ["HV 10", daily?.hv10],
                  ["HV 20", daily?.hv20],
                  ["HV 50", daily?.hv50],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <div className="text-muted-foreground">{k}</div>
                  <div className="text-base">{v != null ? `${v.toFixed(1)}%` : "—"}</div>
                </div>
              ))}
            </div>
            {daily && (
              <LineChart
                className="mt-2"
                label="HV 20 over time"
                height={120}
                times={daily.hvT}
                fmt={(v) => `${v.toFixed(1)}%`}
                series={[{ label: "HV 20", values: daily.hvs, color: "var(--color-primary)" }]}
              />
            )}
            <Note>Annualised from daily moves. The line is HV 20 over the last {daily?.hvs.length ?? 0} days.</Note>
          </Panel>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 @max-[1100px]:grid-cols-2 @max-[720px]:grid-cols-1">
        <Panel title="Spread monitor">
          <div className="num grid grid-cols-3 gap-2 text-xs">
            <div>
              <div className="text-muted-foreground">Now</div>
              <div className={cn("text-base", spreadNow !== null && spreadNow > f.maxSpread && "text-down")}>
                {spreadNow !== null ? usd(spreadNow) : "—"}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">2-min average</div>
              <div className="text-base">{spreadAvg !== null ? usd(spreadAvg) : "—"}</div>
            </div>
            <div>
              <div className="text-muted-foreground">2-min high</div>
              <div className="text-base">{spreadHi !== null ? usd(spreadHi) : "—"}</div>
            </div>
          </div>
          {spreads.length > 1 ? (
            <LineChart
              className="mt-2"
              label="Spread over the last two minutes"
              height={120}
              times={last2.filter((x) => x.s !== null).map((x) => x.t / 1000)}
              fmt={usd}
              series={[{ label: "Spread", values: spreads, color: "var(--color-amber)" }]}
              hlines={[{ value: f.maxSpread, label: "MAX", tone: "down" }]}
            />
          ) : (
            <Empty>
              {live.snap?.spread === undefined
                ? "This feed sends no bid and ask, so there is no spread to show."
                : "Collecting spread readings…"}
            </Empty>
          )}
          <Note>Broker spread in dollars per ounce, from the live bid and ask.</Note>
        </Panel>
        <Panel title="Fast-market detection">
          <b className={cn("block text-xl font-semibold", fast ? "text-down" : "text-up")}>
            {fast ? "Fast market" : "Normal pace"}
          </b>
          <dl className="num m-0 mt-3 grid grid-cols-3 gap-2 text-xs">
            <div>
              <dt className="text-muted-foreground">Last minute</dt>
              <dd className="m-0 text-sm">{minRange !== null ? usd(minRange) : "—"}</dd>
              <dd className="text-muted-foreground m-0">{minX !== null ? `${minX.toFixed(1)}× usual` : ""}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Latest hour</dt>
              <dd className="m-0 text-sm">{hourRange !== null ? usd(hourRange) : "—"}</dd>
              <dd className="text-muted-foreground m-0">
                {hourX !== null ? `${hourX.toFixed(1)}× same hour avg` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Spread</dt>
              <dd className="m-0 text-sm">{spreadX === null ? "—" : spreadX >= 2.5 ? "Widening" : "Steady"}</dd>
              <dd className="text-muted-foreground m-0">vs 2-min average</dd>
            </div>
          </dl>
          <Note>
            Watching live ticks since you opened this page
            {watched < 60_000 ? "; the minute reading settles after a minute" : ""}.
          </Note>
        </Panel>
        <Panel title="Trade filters" className="@max-[1100px]:col-span-full">
          <p className="text-muted-foreground m-0 mb-3 text-[13px]">
            Set the conditions you want to avoid. The check updates every second and stays on this device.
          </p>
          <div className="grid grid-cols-3 gap-3 @max-[480px]:grid-cols-1">
            <Field label="Max spread" hint="Dollars per ounce">
              <input
                type="number"
                step="0.01"
                min="0"
                className={inputCls}
                value={f.maxSpread}
                onChange={(e) => setF({ ...f, maxSpread: Number(e.target.value) || 0 })}
              />
            </Field>
            <Field label="Min ADR left" hint="% of the average daily range">
              <input
                type="number"
                step="5"
                min="0"
                max="100"
                className={inputCls}
                value={f.minAdrLeft}
                onChange={(e) => setF({ ...f, minAdrLeft: Number(e.target.value) || 0 })}
              />
            </Field>
            <Field label="News buffer" hint="Minutes before high-impact US data">
              <input
                type="number"
                step="5"
                min="0"
                className={inputCls}
                value={f.newsBuffer}
                onChange={(e) => setF({ ...f, newsBuffer: Number(e.target.value) || 0 })}
              />
            </Field>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4">
            <span className="text-muted-foreground self-center text-[13px]">Avoid</span>
            <Toggle checked={f.avoidFast} onChange={(v) => setF({ ...f, avoidFast: v })} label="Fast markets" />
            <Toggle checked={f.avoidHigh} onChange={(v) => setF({ ...f, avoidHigh: v })} label="High volatility" />
            <Toggle checked={f.avoidLow} onChange={(v) => setF({ ...f, avoidLow: v })} label="Low volatility" />
          </div>
          <div className="mt-3 rounded-lg border p-3">
            {verdict ? (
              <Chip tone={verdict === "Avoid" ? "down" : verdict === "Clear to trade" ? "up" : "amber"}>{verdict}</Chip>
            ) : (
              <Chip>Waiting for a live price</Chip>
            )}
            {issues.length > 0 && (
              <ul className="m-0 mt-2 grid gap-1 pl-4 text-[13px]">
                {issues.map((i) => (
                  <li key={i.text} className={i.avoid ? "text-down" : ""}>
                    {i.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      </div>
    </Page>
  );
}

function RangeBars({ bars, adr }: { bars: Candle[]; adr: number }) {
  const max = Math.max(adr * 1.15, ...bars.map((b) => b.high - b.low));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => max * k);
  const w = 100 / bars.length;
  const step = Math.ceil(bars.length / 6);
  return (
    <div className="pb-5">
      <div className="relative h-[260px] pl-9">
        {ticks.map((t) => (
          <span
            key={t}
            className="num text-muted-foreground absolute left-0 translate-y-1/2 text-[10px]"
            style={{ bottom: `${(t / max) * 100}%` }}
          >
            ${Math.round(t)}
          </span>
        ))}
        <div className="relative h-full">
          {bars.map((b, i) => {
            const r = b.high - b.low;
            return (
              <div
                key={b.time}
                title={`${formatIstDay(b.time * 1000)}: $${f2(r)}`}
                className={cn("absolute bottom-0 rounded-t-[2px]", r > adr ? "bg-amber" : "bg-primary/70")}
                style={{ left: `calc(${i * w}% + 1px)`, width: `calc(${w}% - 2px)`, height: `${(r / max) * 100}%` }}
              />
            );
          })}
          <div
            className="border-foreground/60 absolute right-0 left-0 border-t border-dashed"
            style={{ bottom: `${(adr / max) * 100}%` }}
          >
            <span className="text-muted-foreground absolute right-0 -translate-y-full text-[10px]">ADR</span>
          </div>
          <div className="text-muted-foreground absolute right-0 -bottom-5 left-0 h-4 text-[10px]">
            {bars.map((b, i) =>
              i % step === 0 ? (
                <span
                  key={b.time}
                  className="absolute -translate-x-1/2 whitespace-nowrap"
                  style={{ left: `${(i + 0.5) * w}%` }}
                >
                  {formatIstDay(b.time * 1000).replace(/^\w+ /, "")}
                </span>
              ) : null,
            )}
          </div>
        </div>
      </div>
      <div className="text-muted-foreground mt-6 flex flex-wrap gap-x-4 text-[11px]">
        <span>
          <i className="bg-primary/70 mr-1 inline-block size-2" />
          Range up to ADR
        </span>
        <span>
          <i className="bg-amber mr-1 inline-block size-2" />
          Range above ADR
        </span>
        <span>
          <i className="border-foreground/60 mr-1 inline-block w-3 border-t border-dashed align-middle" />
          ADR 20
        </span>
      </div>
    </div>
  );
}
