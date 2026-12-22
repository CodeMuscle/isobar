"use client";

import { useEffect, useMemo, useState } from "react";
import { Chip, Empty, Loading, Note, Page, PageHeader, Panel, PaperNotice } from "@/components/shell/page";
import { useHistory } from "@/hooks/use-history";
import { useNow } from "@/hooks/use-now";
import { barsFor, coverage, onHistoryChange } from "@/lib/history-db";
import {
  classifyDays,
  correlation,
  GAP_LABEL,
  KIND_LABEL,
  strategyName,
  type DayKind,
  type DayType,
  type Gap,
} from "@/lib/insights";
import { istDayStart, formatIstDay } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";
import { money, pct, SampleNote, Tile, tone, useTradeSet, type ClosedTrade } from "./common";

const KINDS: DayKind[] = ["trend-up", "trend-down", "sideways", "wild", "drift"];
const GAPS: Gap[] = ["gap-up", "flat", "gap-down"];
const KIND_CLS: Record<DayKind, string> = {
  "trend-up": "bg-up",
  "trend-down": "bg-down",
  sideways: "bg-muted-foreground/60",
  wild: "bg-amber",
  drift: "bg-primary",
};

function useDaily() {
  const live = useHistory("XAUUSD", "1d");
  const [stored, setStored] = useState<Candle[]>([]);
  useEffect(() => {
    let off = false;
    const load = () =>
      coverage()
        .then((have) => barsFor("D1", have))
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

export function MarketWeather() {
  const now = useNow();
  const { trades, ready, controls } = useTradeSet(now);
  const daily = useDaily();
  const types = useMemo(() => classifyDays(daily), [daily]);
  const byDay = useMemo(() => new Map(types.map((t) => [t.day, t])), [types]);

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="Market weather" subtitle="What kind of gold day it was, and which strategies suit it" />
        <Loading label="Reading gold's daily bars…" rows={4} />
      </Page>
    );

  const typed = trades.filter((t) => byDay.has(istDayStart(t.closedAt)));
  const kindOf = (t: ClosedTrade) => byDay.get(istDayStart(t.closedAt))!;
  const today = types[types.length - 1] ?? null;
  const strategies = [...new Set(typed.map(strategyName))].sort();
  const cell = (ts: ClosedTrade[]) => {
    const days = new Set(ts.map((t) => istDayStart(t.closedAt))).size;
    const pnl = ts.reduce((a, t) => a + t.pnl, 0);
    return { trades: ts.length, days, pnl, perDay: days ? pnl / days : 0, wins: ts.filter((t) => t.pnl > 0).length };
  };
  // Run on: 3+ days in a kind, profitable and green on 55%+ of its trades; stay off: losing and 45% or less.
  const advice = (c: ReturnType<typeof cell>) =>
    c.days < 3
      ? null
      : c.pnl > 0 && c.wins / c.trades >= 0.55
        ? "run"
        : c.pnl < 0 && c.wins / c.trades <= 0.45
          ? "off"
          : null;
  const scoreRows = strategies.map((s) => ({
    s,
    cells: KINDS.map((k) => cell(typed.filter((t) => strategyName(t) === s && kindOf(t).kind === k))),
  }));
  const flat = scoreRows
    .flatMap((r) => r.cells.map((c, i) => ({ s: r.s, k: KINDS[i], c })))
    .filter((x) => x.c.days >= 3);
  const edge = flat.reduce<(typeof flat)[number] | null>((b, x) => (!b || x.c.perDay > b.c.perDay ? x : b), null);
  const leak = flat.reduce<(typeof flat)[number] | null>((b, x) => (!b || x.c.perDay < b.c.perDay ? x : b), null);
  // Direction bias: daily P&L against gold's daily move.
  const dailyPnl = new Map<number, number>();
  for (const t of typed) dailyPnl.set(istDayStart(t.closedAt), (dailyPnl.get(istDayStart(t.closedAt)) ?? 0) + t.pnl);
  const pairs = [...dailyPnl].map(([d, p]) => ({ move: byDay.get(d)!.move, pnl: p }));
  const r = correlation(
    pairs.map((p) => p.move),
    pairs.map((p) => p.pnl),
  );
  const recent = types.slice(-10);

  return (
    <Page>
      <PageHeader
        title="Market weather"
        subtitle="What kind of gold day it was, and which strategies suit it"
        aside={controls}
      />
      <PaperNotice>
        Each gold day is labelled from its own daily candle against the 20 days before it: trend up or down, sideways,
        wild or mild drift, and whether it opened with a gap. Trades count on the day they closed. Days the feed or
        imported history doesn&apos;t cover are left out.
      </PaperNotice>
      <SampleNote n={typed.length} />

      {today && (
        <Panel title={`Gold · latest day · ${formatIstDay(today.day)}`}>
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-5 @max-[640px]:grid-cols-1">
            <div>
              <div
                className={cn(
                  "num text-[44px] leading-none font-semibold tracking-[-0.02em]",
                  today.kind === "trend-up"
                    ? "text-up"
                    : today.kind === "trend-down"
                      ? "text-down"
                      : today.kind === "wild"
                        ? "text-amber"
                        : "text-primary",
                )}
                data-testid="weather-today"
              >
                {KIND_LABEL[today.kind]}
              </div>
              <div className="mt-2">
                <Chip tone="muted">{GAP_LABEL[today.gap]}</Chip>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2 @max-[640px]:grid-cols-2">
              <Tile
                label="Move"
                value={
                  <span className={tone(today.move)}>
                    {today.move >= 0 ? "+" : ""}
                    {today.move.toFixed(2)}%
                  </span>
                }
              />
              <Tile label="Range vs normal" value={`${today.rangeX.toFixed(2)}×`} />
              <Tile label="Closed at" value={`${Math.round(today.closedAt * 100)}%`} sub="of the day's range" />
              <Tile
                label="Your trades"
                value={
                  <span className={tone(dailyPnl.get(today.day) ?? 0)}>{money(dailyPnl.get(today.day) ?? 0)}</span>
                }
              />
            </div>
          </div>
        </Panel>
      )}

      <Panel title="How it opened">
        <div className="grid grid-cols-3 gap-3 @max-[900px]:grid-cols-1">
          {GAPS.map((g) => {
            const days = types.filter((t) => t.gap === g);
            const ts = typed.filter((t) => kindOf(t).gap === g);
            const rows = strategies
              .map((s) => ({ s, c: cell(ts.filter((t) => strategyName(t) === s)) }))
              .filter((x) => x.c.trades);
            return (
              <div key={g} className="rounded-xl border p-3.5">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 font-medium">{GAP_LABEL[g]}</span>
                  {today?.gap === g && <Chip tone="blue">Latest</Chip>}
                </div>
                <div className="text-muted-foreground text-xs">
                  {days.length} days · {pct(days.length, types.length)} of days open like this
                </div>
                <ul className="m-0 mt-2 grid list-none gap-1 p-0 text-[13px]">
                  {rows.length === 0 ? (
                    <li className="text-muted-foreground">No trades on these days.</li>
                  ) : (
                    rows.map((x) => (
                      <li key={x.s} className="flex gap-2">
                        <span className="min-w-0 flex-1 truncate">{x.s}</span>
                        <span className={cn("num", tone(x.c.pnl))}>{money(x.c.perDay)} a day</span>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            );
          })}
        </div>
      </Panel>

      <div className="grid grid-cols-3 gap-3 @max-[900px]:grid-cols-1">
        <Highlight title="Biggest edge" tone="up" x={edge} />
        <Highlight title="Biggest leak" tone="down" x={leak && leak.c.perDay < 0 ? leak : null} />
        <div className="rounded-xl border p-3.5 text-[13px]">
          <div className="text-muted-foreground text-xs">Lately</div>
          <div className="mt-1 font-medium">
            {recent.length
              ? `${recent.filter((d) => d.kind === "trend-up" || d.kind === "trend-down").length} of the last ${recent.length} days trended`
              : "No days yet"}
          </div>
          <div className="mt-2 flex gap-1" aria-hidden="true">
            {recent.map((d) => (
              <span
                key={d.day}
                className={cn("h-6 flex-1 rounded", KIND_CLS[d.kind])}
                title={`${formatIstDay(d.day)} · ${KIND_LABEL[d.kind]}`}
              />
            ))}
          </div>
        </div>
      </div>

      <Panel title="Each strategy in every kind of day">
        {scoreRows.length === 0 ? (
          <Empty>No trades on days the daily bars cover yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className="text-muted-foreground border-b px-3 py-2 text-left text-xs font-medium">Strategy</th>
                  {KINDS.map((k) => (
                    <th key={k} className="text-muted-foreground border-b px-3 py-2 text-right text-xs font-medium">
                      {KIND_LABEL[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scoreRows.map((row) => (
                  <tr key={row.s}>
                    <td className="max-w-[220px] truncate border-b px-3 py-2.5 font-medium">{row.s}</td>
                    {row.cells.map((c, i) => {
                      const a = advice(c);
                      return (
                        <td key={KINDS[i]} className="border-b px-3 py-2.5 text-right">
                          {c.trades ? (
                            <>
                              <div className={cn("num", tone(c.pnl))}>{money(c.pnl)}</div>
                              <div className="text-muted-foreground text-xs">
                                {c.days}d · {pct(c.wins, c.trades)} won
                                {a && (
                                  <span className={a === "run" ? "text-up" : "text-down"}>
                                    {" "}
                                    · {a === "run" ? "run on" : "stay off"}
                                  </span>
                                )}
                              </div>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Note>
          Run on: 3 or more days of that kind, in profit, and 55% or more of the trades won. Stay off: 3 or more days,
          losing, and 45% or fewer won. Anything else isn&apos;t clear enough to call.
        </Note>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-6 @max-[1000px]:grid-cols-1">
        <Panel title="The climate: every gold day">
          {types.length === 0 ? (
            <Empty>No daily gold bars yet.</Empty>
          ) : (
            <>
              <div
                className="flex h-[120px] items-end gap-[2px] overflow-x-auto"
                role="img"
                aria-label="Each day's range against normal, coloured by kind of day"
              >
                {types.slice(-90).map((d) => (
                  <span
                    key={d.day}
                    title={`${formatIstDay(d.day)} · ${KIND_LABEL[d.kind]} · ${d.move.toFixed(2)}% · range ${d.rangeX.toFixed(2)}×${dailyPnl.has(d.day) ? ` · you ${money(dailyPnl.get(d.day)!)}` : ""}`}
                    className={cn("min-w-[5px] flex-1 rounded-t-sm", KIND_CLS[d.kind])}
                    style={{ height: `${Math.min(100, (d.rangeX / 2.2) * 100)}%` }}
                  />
                ))}
              </div>
              <div className="mt-4 grid grid-cols-5 gap-2 @max-[700px]:grid-cols-2">
                {KINDS.map((k) => {
                  const days = types.filter((t) => t.kind === k);
                  const p = typed.filter((t) => kindOf(t).kind === k).reduce((a, t) => a + t.pnl, 0);
                  return (
                    <div key={k} className="rounded-xl border p-3">
                      <div className="flex items-center gap-1.5 text-[13px] font-medium">
                        <span className={cn("size-2.5 rounded-sm", KIND_CLS[k])} />
                        {KIND_LABEL[k]}
                      </div>
                      <div className="num mt-1 text-[20px] font-semibold">{days.length}</div>
                      <div className="text-muted-foreground text-xs">
                        {pct(days.length, types.length)} · you <span className={tone(p)}>{money(p)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </Panel>
        <Panel title="Does your P&L just follow gold?">
          <div className="num text-[34px] leading-none font-semibold">{r === null ? "—" : r.toFixed(2)}</div>
          <p className="text-muted-foreground m-0 mt-2 text-[13px]">
            {r === null
              ? "Needs 3 or more trading days on covered dates."
              : Math.abs(r) < 0.3
                ? "No strong lean: wins and losses don't depend much on which way gold went that day."
                : r > 0
                  ? "You do better on days gold rises: the results lean long."
                  : "You do better on days gold falls: the results lean short."}
          </p>
          <div
            className="relative mt-4 h-[180px] rounded-lg border"
            role="img"
            aria-label="Each day: gold's move against your P&L"
          >
            <div className="bg-border absolute inset-x-0 top-1/2 h-px" />
            <div className="bg-border absolute inset-y-0 left-1/2 w-px" />
            {pairs.map((p, i) => {
              const mx = Math.max(0.5, ...pairs.map((q) => Math.abs(q.move)));
              const my = Math.max(1, ...pairs.map((q) => Math.abs(q.pnl)));
              return (
                <span
                  key={i}
                  className={cn("absolute size-2.5 -translate-1/2 rounded-full", p.pnl >= 0 ? "bg-up" : "bg-down")}
                  style={{ left: `${50 + (p.move / mx) * 46}%`, top: `${50 - (p.pnl / my) * 44}%` }}
                />
              );
            })}
          </div>
          <Note>
            Across: gold&apos;s move that day. Up: your P&amp;L that day. The number is the correlation, from −1 to +1.
          </Note>
        </Panel>
      </div>
    </Page>
  );
}

function Highlight({
  title,
  tone: t,
  x,
}: {
  title: string;
  tone: "up" | "down";
  x: { s: string; k: DayKind; c: { perDay: number; days: number; pnl: number } } | null;
}) {
  return (
    <div className={cn("rounded-xl border border-l-4 p-3.5 text-[13px]", t === "up" ? "border-l-up" : "border-l-down")}>
      <div className="text-muted-foreground text-xs">{title}</div>
      {x ? (
        <>
          <div className="mt-1 font-medium">
            {x.s} on {KIND_LABEL[x.k].toLowerCase()} days
          </div>
          <div className={cn("num mt-1 text-[20px] font-semibold", tone(x.c.perDay))}>{money(x.c.perDay)} a day</div>
          <div className="text-muted-foreground text-xs">
            {x.c.days} days · {money(x.c.pnl)} in all
          </div>
        </>
      ) : (
        <div className="text-muted-foreground mt-1">Needs 3 or more days in one kind of day.</div>
      )}
    </div>
  );
}

export type { DayType };
