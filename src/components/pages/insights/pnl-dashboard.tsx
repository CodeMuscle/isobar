"use client";

import { useMemo } from "react";
import { LineChart } from "@/components/shell/line-chart";
import { Empty, Loading, Note, Page, PageHeader, Panel, PaperNotice } from "@/components/shell/page";
import { useNow } from "@/hooks/use-now";
import { byWeekday, dayReports, outcomeBands, summary, tradeDays, dailyCurve } from "@/lib/insights";
import { formatIstDay, istDayStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { Bars, money, pct, plain, SampleNote, SignedBar, Tile, tone, useTradeSet } from "./common";

const DAY = 864e5;

export function PnlDashboard() {
  const now = useNow();
  const { trades, ready, controls } = useTradeSet(now);
  const reports = useMemo(() => dayReports(trades), [trades]);
  const days = useMemo(() => tradeDays(trades), [trades]);

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="P&L dashboard" subtitle="Every trading day at a glance" />
        <Loading label="Reading the journal…" rows={4} />
      </Page>
    );

  const s = summary(trades);
  const perDay = new Map(reports.map((r) => [r.day, r.pnl]));
  const curve = dailyCurve(trades, days);
  const green = reports.filter((r) => r.pnl > 0);
  const redDays = reports.filter((r) => r.pnl < 0);
  const avgGreen = green.length ? green.reduce((a, r) => a + r.pnl, 0) / green.length : 0;
  const avgRed = redDays.length ? redDays.reduce((a, r) => a + r.pnl, 0) / redDays.length : 0;
  // Streaks of green and red days, oldest first.
  const ordered = [...reports].reverse();
  let cur = 0;
  let bestG = 0;
  let worstR = 0;
  for (const r of ordered) {
    cur = r.pnl > 0 ? Math.max(0, cur) + 1 : r.pnl < 0 ? Math.min(0, cur) - 1 : 0;
    bestG = Math.max(bestG, cur);
    worstR = Math.min(worstR, cur);
  }
  const best = trades.reduce<(typeof trades)[number] | null>((b, t) => (!b || t.pnl > b.pnl ? t : b), null);
  const top5 = [...trades]
    .sort((a, b) => b.pnl - a.pnl)
    .slice(0, 5)
    .reduce((a, t) => a + t.pnl, 0);
  const bands = outcomeBands(trades, 10);
  const weekdays = byWeekday(trades).slice(0, 5);
  const wMax = Math.max(1, ...weekdays.map((w) => Math.abs(w.pnl)));

  // A 26-week heatmap ending this week, Monday-first columns.
  const today = istDayStart(now);
  const wd = (new Date(today + 5.5 * 36e5).getUTCDay() + 6) % 7;
  const start = today - wd * DAY - 25 * 7 * DAY;
  const weeks = Array.from({ length: 26 }, (_, w) => Array.from({ length: 7 }, (_, d) => start + (w * 7 + d) * DAY));
  const hMax = Math.max(1, ...reports.map((r) => Math.abs(r.pnl)));

  return (
    <Page>
      <PageHeader title="P&L dashboard" subtitle="Every trading day at a glance" aside={controls} />
      <PaperNotice>Closed gold paper trades, counted on the IST day they closed.</PaperNotice>
      <SampleNote n={trades.length} />

      <div className="grid grid-cols-6 gap-3 @max-[1100px]:grid-cols-3 @max-[520px]:grid-cols-2">
        <Tile
          label="Net"
          value={
            <span className={tone(s.pnl)} data-testid="pnl-net">
              {money(s.pnl)}
            </span>
          }
          sub={`${s.trades} trades`}
        />
        <Tile label="Green days" value={`${s.greenDays} of ${s.days}`} sub={pct(s.greenDays, s.days)} />
        <Tile label="Average green day" value={<span className="text-up">{money(avgGreen)}</span>} />
        <Tile label="Average red day" value={<span className="text-down">{money(avgRed)}</span>} />
        <Tile label="Longest green run" value={`${bestG} days`} sub={`red run ${-worstR} days`} />
        <Tile label="Deepest dip" value={plain(s.deepestDip)} sub={`worst day ${money(s.worstDay)}`} />
      </div>

      <Panel title="The last 26 weeks">
        <div className="overflow-x-auto">
          <div
            className="flex min-w-max gap-1"
            role="img"
            aria-label="Daily P&L for the last 26 weeks, green for gains and red for losses"
          >
            <div className="text-muted-foreground mr-1 grid grid-rows-7 gap-1 text-[10px]">
              {["Mon", "", "Wed", "", "Fri", "", "Sun"].map((d, i) => (
                <span key={i} className="flex h-4 items-center">
                  {d}
                </span>
              ))}
            </div>
            {weeks.map((w) => (
              <div key={w[0]} className="grid grid-rows-7 gap-1">
                {w.map((d) => {
                  const v = perDay.get(d);
                  return (
                    <span
                      key={d}
                      title={`${formatIstDay(d)}${v === undefined ? " · no trades" : ` · ${money(v)}`}`}
                      className={cn("size-4 rounded-[3px]", d > today && "opacity-0")}
                      style={{
                        background:
                          v === undefined || v === 0
                            ? "var(--color-muted)"
                            : `color-mix(in oklab, var(--color-${v > 0 ? "up" : "down"}) ${Math.round(25 + (Math.abs(v) / hMax) * 70)}%, transparent)`,
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <Note>Darker means a bigger day. Grey: no closed trades.</Note>
      </Panel>

      <div className="grid grid-cols-2 gap-6 @max-[1000px]:grid-cols-1">
        <Panel title="Running P&L">
          {days.length >= 2 ? (
            <LineChart
              label="Running P&L by day"
              times={days.map((d) => d / 1000)}
              series={[
                { label: "Running P&L", values: curve.map((c) => c.pnl), color: "var(--color-primary)", width: 2 },
              ]}
              fmt={(v) => money(v)}
              zero
              height={220}
            />
          ) : (
            <Empty>Needs trades on two or more days.</Empty>
          )}
        </Panel>
        <Panel title="How trades end">
          {bands.length ? (
            <Bars
              label="Number of trades by P&L band"
              height={160}
              items={bands.map((b, i) => ({
                key: String(i),
                label: `${Math.round(b.from)}`,
                value: b.from + b.to >= 0 ? b.count : -b.count,
                title: `${money(b.from)} to ${money(b.to)}: ${b.count} trades`,
              }))}
            />
          ) : (
            <Empty>No trades in range.</Empty>
          )}
          <Note>
            Bars count trades in each dollar band, losses below the line. Labels are each band&apos;s lower edge.
          </Note>
        </Panel>
      </div>

      <div className="grid grid-cols-2 gap-6 @max-[1000px]:grid-cols-1">
        <Panel title="By weekday (IST entry day)">
          <ul className="m-0 grid list-none gap-2.5 p-0 text-[13px]">
            {weekdays.map((w) => (
              <li key={w.name} className="grid grid-cols-[48px_minmax(0,1fr)_96px] items-center gap-3">
                <span className="font-medium">{w.name}</span>
                <SignedBar value={w.pnl} max={wMax} />
                <span className={cn("num text-right", tone(w.pnl))}>
                  {money(w.pnl)}
                  <span className="text-muted-foreground block text-[11px]">{w.trades} trades</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="How much rests on a few trades">
          {trades.length && best ? (
            <div className="grid gap-3 text-[13px]">
              <div className="grid grid-cols-2 gap-3">
                <Tile
                  label="Best single trade"
                  value={<span className="text-up">{money(best.pnl)}</span>}
                  sub={formatIstDay(best.closedAt)}
                />
                <Tile
                  label="Without it"
                  value={<span className={tone(s.pnl - best.pnl)}>{money(s.pnl - best.pnl)}</span>}
                />
                <Tile
                  label="Top 5 trades"
                  value={<span className="text-up">{money(top5)}</span>}
                  sub={s.pnl > 0 ? `${Math.round((top5 / s.pnl) * 100)}% of the net` : ""}
                />
                <Tile label="Without them" value={<span className={tone(s.pnl - top5)}>{money(s.pnl - top5)}</span>} />
              </div>
              <p className="text-muted-foreground m-0">
                {s.pnl > 0 && s.pnl - top5 < 0
                  ? "The net rests on a handful of big winners: without the top five it would be a loss."
                  : s.pnl > 0
                    ? "The net holds up without the biggest winners."
                    : "Not in profit yet, so there's nothing to lean on."}
              </p>
            </div>
          ) : (
            <Empty>No trades in range.</Empty>
          )}
        </Panel>
      </div>
    </Page>
  );
}
