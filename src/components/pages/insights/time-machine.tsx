"use client";

import { useEffect, useMemo, useState } from "react";
import { CandleChart, type ChartMarker } from "@/components/dashboard/candle-chart";
import { LineChart } from "@/components/shell/line-chart";
import { Empty, Loading, Note, Page, PageHeader, Panel, PaperNotice, Seg } from "@/components/shell/page";
import { useHistory } from "@/hooks/use-history";
import { useNow } from "@/hooks/use-now";
import { barsFor, coverage, onHistoryChange } from "@/lib/history-db";
import { byHour, dayReports, istMinutes, stopEnteringAt, strategyName, weekdayHourGrid } from "@/lib/insights";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";
import { money, Bars, SampleNote, Tile, tone, useTradeSet, type ClosedTrade } from "./common";

const SPEEDS = [
  { id: "1", label: "1×" },
  { id: "4", label: "4×" },
  { id: "16", label: "16×" },
] as const;
type Speed = (typeof SPEEDS)[number]["id"];

/** 15M gold bars: the live feed's, plus imported history when there is some. */
function useBars15() {
  const live = useHistory("XAUUSD", "15m");
  const [stored, setStored] = useState<Candle[]>([]);
  useEffect(() => {
    let off = false;
    const load = () =>
      coverage()
        .then((have) => barsFor("M15", have))
        .then((r) => !off && setStored(r?.bars ?? []))
        .catch(() => {});
    load();
    const un = onHistoryChange(load);
    return () => {
      off = true;
      un();
    };
  }, []);
  return useMemo(() => {
    const m = new Map<number, Candle>();
    for (const c of stored) m.set(c.time, c);
    for (const c of live.candles) m.set(c.time, c);
    return [...m.values()].sort((a, b) => a.time - b.time);
  }, [stored, live.candles]);
}

export function TimeMachine() {
  const now = useNow();
  const { trades, ready, controls } = useTradeSet(now);
  const reports = useMemo(() => dayReports(trades), [trades]);
  const [dayPick, setDay] = useState<number | null>(null);
  const day = dayPick ?? reports[0]?.day ?? null;
  const rep = reports.find((r) => r.day === day) ?? null;
  const bars = useBars15();
  const dayBars = useMemo(
    () => (day === null ? [] : bars.filter((c) => c.time * 1000 >= day && c.time * 1000 < day + 864e5)),
    [bars, day],
  );
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>("4");
  const at = cursor ?? dayBars.length - 1;

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(
      () =>
        setCursor((c) => {
          const next = (c ?? -1) + 1;
          if (next >= dayBars.length - 1) {
            setPlaying(false);
            return dayBars.length - 1;
          }
          return next;
        }),
      1000 / Number(speed),
    );
    return () => clearInterval(id);
  }, [playing, speed, dayBars.length]);

  if (!ready || !now)
    return (
      <Page>
        <PageHeader
          title="Time machine"
          subtitle="Replay a trading day, and see when in the day you make and lose money"
        />
        <Loading label="Reading the journal…" rows={4} />
      </Page>
    );

  const until = dayBars[at] ? (dayBars[at].time + 900) * 1000 : (day ?? 0) + 864e5;
  const dayTrades = rep?.trades_ ?? [];
  const seenTrades = dayTrades.filter((t) => t.openedAt <= until);
  const bookedSoFar = dayTrades.filter((t) => t.closedAt <= until).reduce((a, t) => a + t.pnl, 0);
  const markers: ChartMarker[] = seenTrades.flatMap((t) => {
    const bar = (ms: number) => Math.floor(ms / 1000 / 900) * 900;
    const m: ChartMarker[] = [
      { time: bar(t.openedAt), side: t.side > 0 ? "buy" : "sell", text: t.side > 0 ? "Buy" : "Sell" },
    ];
    if (t.closedAt <= until) m.push({ time: bar(t.closedAt), side: "exit", text: money(t.pnl), win: t.pnl > 0 });
    return m;
  });
  const moments = rep ? momentsOf(rep.trades_) : [];
  const grid = weekdayHourGrid(trades);
  const gridMax = Math.max(1, ...grid.flatMap((r) => r.cells.map((c) => Math.abs(c?.pnl ?? 0))));
  const hours = byHour(trades);
  const stopAt = stopEnteringAt(trades);
  const activeHours = hours.filter((h) => h.trades > 0);
  const bestHour = activeHours.reduce<(typeof hours)[number] | null>((b, h) => (!b || h.pnl > b.pnl ? h : b), null);
  const worstHour = activeHours.reduce<(typeof hours)[number] | null>((b, h) => (!b || h.pnl < b.pnl ? h : b), null);

  return (
    <Page>
      <PageHeader
        title="Time machine"
        subtitle="Replay a trading day, and see when in the day you make and lose money"
        aside={controls}
      />
      <PaperNotice>
        Replays your closed paper trades on the gold 15M chart for the day you pick. Days older than the live
        feed&apos;s few days of 15M bars need imported history (Sync &amp; connections → Price history) for the chart;
        the trades and numbers show either way. Times are IST.
      </PaperNotice>
      <SampleNote n={trades.length} />

      <Panel
        title={rep ? formatIstDay(rep.day) : "Pick a day"}
        right={
          <>
            <label className="sr-only" htmlFor="tm-day">
              Day
            </label>
            <select
              id="tm-day"
              value={day ?? ""}
              onChange={(e) => {
                setDay(Number(e.target.value));
                setCursor(null);
                setPlaying(false);
              }}
              className="bg-background h-10 max-w-[240px] min-w-0 rounded-lg border px-2.5 text-[13px]"
            >
              {reports.map((r) => (
                <option key={r.day} value={r.day}>
                  {formatIstDay(r.day)} · {money(r.pnl)}
                </option>
              ))}
            </select>
          </>
        }
      >
        {!rep ? (
          <Empty>No days with closed trades in this range yet.</Empty>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,280px)] gap-5 @max-[980px]:grid-cols-1">
            <div className="min-w-0">
              {dayBars.length ? (
                <CandleChart
                  candles={dayBars.slice(0, at + 1)}
                  decimals={2}
                  seriesKey={`tm:${day}`}
                  onHover={() => {}}
                  dimmed={false}
                  markers={markers}
                  heightClass="h-[360px] @max-[640px]:h-[260px]"
                  label={`Gold 15M on ${formatIstDay(rep.day)} with that day's trades`}
                />
              ) : (
                <Empty>
                  No 15M gold bars for this day in the live feed or imported history, so there is no chart to replay.
                  The day&apos;s trades are listed on the right.
                </Empty>
              )}
              {dayBars.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    className="hover:bg-accent grid size-10 place-items-center rounded-lg border"
                    aria-label="Back to the start of the day"
                    onClick={() => {
                      setCursor(0);
                      setPlaying(false);
                    }}
                  >
                    <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
                      <path d="M6 5h2v14H6zM20 5v14L9 12z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="bg-primary text-primary-foreground grid size-11 place-items-center rounded-full"
                    aria-label={playing ? "Pause" : "Play"}
                    onClick={() => {
                      if (!playing && at >= dayBars.length - 1) setCursor(0);
                      setPlaying(!playing);
                    }}
                  >
                    <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
                      {playing ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M7 5v14l12-7z" />}
                    </svg>
                  </button>
                  <Seg label="Replay speed" value={speed} onChange={setSpeed} options={[...SPEEDS]} />
                  <label className="sr-only" htmlFor="tm-scrub">
                    Replay position
                  </label>
                  <input
                    id="tm-scrub"
                    type="range"
                    min={0}
                    max={Math.max(0, dayBars.length - 1)}
                    value={at}
                    onChange={(e) => {
                      setCursor(Number(e.target.value));
                      setPlaying(false);
                    }}
                    className="accent-primary h-8 min-w-[140px] flex-1"
                  />
                  <span className="num text-[13px]">
                    {dayBars[at] ? formatIstTime(dayBars[at].time * 1000) : ""} ·{" "}
                    <span className={tone(bookedSoFar)}>{money(bookedSoFar)}</span>
                  </span>
                </div>
              )}
            </div>
            <div className="grid content-start gap-3">
              <div className="grid grid-cols-2 gap-2">
                <Tile
                  label="Day result"
                  value={<span className={tone(rep.pnl)}>{money(rep.pnl)}</span>}
                  sub={`${rep.trades} trades · ${rep.wins} won`}
                />
                <Tile
                  label="High of the day"
                  value={<span className="text-up">{money(rep.peak)}</span>}
                  sub={`low ${money(rep.low)}`}
                />
              </div>
              <ul className="m-0 grid list-none gap-1 p-0 text-[13px]">
                {dayTrades.map((t) => (
                  <li
                    key={t.id}
                    className={cn("flex items-baseline gap-2 border-b py-1.5", t.openedAt > until && "opacity-45")}
                  >
                    <span className="text-muted-foreground w-[64px]">{formatIstTime(t.openedAt)}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {t.side > 0 ? "Buy" : "Sell"} · {strategyName(t)}
                    </span>
                    <span className={cn("num", tone(t.pnl))}>{money(t.pnl)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Panel>

      {rep && moments.length > 0 && (
        <Panel title="What happened, and why it mattered">
          <div className="grid grid-cols-3 gap-3 @max-[1000px]:grid-cols-2 @max-[560px]:grid-cols-1">
            {moments.map((m) => (
              <div
                key={m.title}
                className={cn(
                  "rounded-xl border border-l-4 p-3.5 text-[13px]",
                  m.value >= 0 ? "border-l-up" : "border-l-down",
                )}
              >
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 font-medium">{m.title}</span>
                  <span className={cn("num font-semibold", tone(m.value))}>{money(m.value)}</span>
                </div>
                <p className="text-muted-foreground m-0 mt-1.5">{m.text}</p>
                {m.at && (
                  <button
                    type="button"
                    className="text-primary mt-2 min-h-9 text-xs underline underline-offset-2"
                    onClick={() => {
                      const i = dayBars.findIndex((c) => (c.time + 900) * 1000 > m.at!);
                      if (i >= 0) {
                        setCursor(i);
                        setPlaying(false);
                      }
                    }}
                  >
                    Jump to {formatIstTime(m.at)}
                  </button>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel title="Weekday × entry hour (IST), across every trade in range">
        {trades.length === 0 ? (
          <Empty>No trades in range.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table
              className="w-full min-w-[920px] border-separate border-spacing-1 text-[11px]"
              data-testid="weekday-hour"
            >
              <thead>
                <tr>
                  <th className="text-muted-foreground w-20 text-left font-normal" />
                  {Array.from({ length: 24 }, (_, h) => (
                    <th key={h} className="text-muted-foreground font-normal">
                      {String(h).padStart(2, "0")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.map((r) => (
                  <tr key={r.name}>
                    <th className="text-left text-[12px] font-medium whitespace-nowrap">{r.name}</th>
                    {r.cells.map((c, h) => (
                      <td
                        key={h}
                        title={c ? `${r.name} ${h}:00 · ${c.trades} trades · ${money(c.pnl)}` : undefined}
                        className="num h-8 rounded text-center"
                        style={
                          c
                            ? {
                                background: `color-mix(in oklab, var(--color-${c.pnl >= 0 ? "up" : "down"}) ${Math.round(12 + (Math.abs(c.pnl) / gridMax) * 55)}%, transparent)`,
                              }
                            : { background: "var(--color-muted)" }
                        }
                      >
                        {c ? Math.round(c.pnl) : ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Note>
          Each cell is the dollar total of trades entered in that IST hour on that weekday. Empty cells had no trades.
        </Note>
      </Panel>

      <div className="grid grid-cols-2 gap-6 @max-[1000px]:grid-cols-1">
        <Panel title="By entry hour (IST)">
          <Bars
            label="P&L by IST entry hour"
            items={hours.map((h) => ({
              key: String(h.hour),
              label: String(h.hour).padStart(2, "0"),
              value: h.pnl,
              title: `${h.trades} trades · ${money(h.pnl)}`,
            }))}
          />
          <div className="mt-3 grid gap-1 text-[13px]">
            {bestHour && bestHour.pnl > 0 && (
              <div>
                Best hour:{" "}
                <b>
                  {String(bestHour.hour).padStart(2, "0")}:00–{String(bestHour.hour + 1).padStart(2, "0")}:00
                </b>
                , <span className="text-up">{money(bestHour.pnl)}</span> on {bestHour.trades} trades.
              </div>
            )}
            {worstHour && worstHour.pnl < 0 && (
              <div>
                Worst hour:{" "}
                <b>
                  {String(worstHour.hour).padStart(2, "0")}:00–{String(worstHour.hour + 1).padStart(2, "0")}:00
                </b>
                , <span className="text-down">{money(worstHour.pnl)}</span> on {worstHour.trades} trades.
              </div>
            )}
          </div>
        </Panel>
        <Panel title="If you had stopped entering at…">
          {trades.length ? (
            <LineChart
              label="Total if no new trades had been entered from each IST hour"
              times={stopAt.map((s) => s.hour * 3600)}
              series={[{ label: "Total", values: stopAt.map((s) => s.pnl), color: "var(--color-primary)", width: 2 }]}
              fmt={(v) => money(v)}
              xLabel={(t) => `${String(t / 3600).padStart(2, "0")}:00`}
              zero
              height={200}
            />
          ) : (
            <Empty>No trades in range.</Empty>
          )}
          <Note>
            The line at each hour is what all trades entered before that IST time added up to. Trades already open are
            kept as they closed.
          </Note>
        </Panel>
      </div>
    </Page>
  );
}

interface Moment {
  title: string;
  value: number;
  text: string;
  at?: number;
}
function momentsOf(ts: ClosedTrade[]): Moment[] {
  if (!ts.length) return [];
  const out: Moment[] = [];
  const best = ts.reduce((b, t) => (t.pnl > b.pnl ? t : b));
  const worst = ts.reduce((b, t) => (t.pnl < b.pnl ? t : b));
  const desc = (t: ClosedTrade) =>
    `${t.side > 0 ? "Buy" : "Sell"} by ${strategyName(t)}, ${formatIstTime(t.openedAt)} to ${formatIstTime(t.closedAt)}${t.reason ? `, closed by its ${t.reason}` : ""}.`;
  if (best.pnl > 0) out.push({ title: "Best trade", value: best.pnl, text: desc(best), at: best.openedAt });
  if (worst.pnl < 0) out.push({ title: "Worst trade", value: worst.pnl, text: desc(worst), at: worst.openedAt });
  const byHr = new Map<number, number>();
  for (const t of ts)
    byHr.set(Math.floor(istMinutes(t.openedAt) / 60), (byHr.get(Math.floor(istMinutes(t.openedAt) / 60)) ?? 0) + t.pnl);
  const hrs = [...byHr].sort((a, b) => b[1] - a[1]);
  if (hrs.length > 1 && hrs[0][1] > 0)
    out.push({
      title: "Best hour",
      value: hrs[0][1],
      text: `Trades entered ${String(hrs[0][0]).padStart(2, "0")}:00–${String(hrs[0][0] + 1).padStart(2, "0")}:00 IST.`,
    });
  if (hrs.length > 1 && hrs[hrs.length - 1][1] < 0)
    out.push({
      title: "Worst hour",
      value: hrs[hrs.length - 1][1],
      text: `Trades entered ${String(hrs[hrs.length - 1][0]).padStart(2, "0")}:00–${String(hrs[hrs.length - 1][0] + 1).padStart(2, "0")}:00 IST.`,
    });
  // Losses in a row within the day.
  let run = 0;
  let worstRun = 0;
  let runPnl = 0;
  let worstRunPnl = 0;
  for (const t of [...ts].sort((a, b) => a.closedAt - b.closedAt)) {
    if (t.pnl < 0) {
      run++;
      runPnl += t.pnl;
      if (run > worstRun) {
        worstRun = run;
        worstRunPnl = runPnl;
      }
    } else {
      run = 0;
      runPnl = 0;
    }
  }
  if (worstRun >= 2)
    out.push({
      title: `${worstRun} losses in a row`,
      value: worstRunPnl,
      text: "Consecutive losing trades by close time. A loss-streak stop on the What-if page shows what stopping would have kept.",
    });
  let r = 0;
  let p = 0;
  let peakGap = 0;
  for (const t of [...ts].sort((x, y) => x.closedAt - y.closedAt)) {
    r += t.pnl;
    p = Math.max(p, r);
    peakGap = Math.max(peakGap, p - r);
  }
  if (peakGap > 0)
    out.push({
      title: "Given back from the day's high",
      value: -peakGap,
      text: "The largest fall in booked P&L from its high point of the day.",
    });
  return out;
}
