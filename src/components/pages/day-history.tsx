"use client";

import { useMemo, useState } from "react";
import { LineChart } from "@/components/shell/line-chart";
import { Chip, Empty, Panel, TableWrap, td, th } from "@/components/shell/page";
import { openTradeDetail } from "@/hooks/use-chats";
import type { ClosedTrade } from "@/lib/desk";
import { formatNumber, signed } from "@/lib/format";
import { dayReports, strategyName, type DayReport } from "@/lib/insights";
import { formatIstDate, formatIstDay, formatIstTime, istDayStart } from "@/lib/time";
import { cn } from "@/lib/utils";

const DAY = 864e5;
const money = (v: number) => signed(v, 2, "$");
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-muted-foreground");
const REASON: Record<string, string> = {
  stop: "Stop",
  target: "Target",
  manual: "Closed by hand",
  guard: "Risk guard",
};
const reasonOf = (t: ClosedTrade) => (t.reason ? (REASON[t.reason] ?? t.reason) : "—");
const rOf = (t: ClosedTrade) => {
  const risk = t.stop === null ? 0 : Math.abs(t.entry - t.stop);
  return risk > 0 ? ((t.exit - t.entry) * t.side) / risk : null;
};
const held = (t: ClosedTrade) => {
  const m = Math.round((t.closedAt - t.openedAt) / 60_000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
/** "2026-12-21" for an IST midnight, for the date input. */
const isoDay = (d: number) => new Date(d + 5.5 * 36e5).toISOString().slice(0, 10);
const fromIso = (s: string) => istDayStart(Date.parse(`${s}T00:00:00+05:30`));

function csv(r: DayReport) {
  const head = [
    "Opened (IST)",
    "Closed (IST)",
    "Strategy",
    "Side",
    "Lots",
    "Entry",
    "Stop",
    "Target",
    "Exit",
    "R",
    "P&L",
    "Closed by",
  ];
  const rows = r.trades_.map((t) => [
    `${formatIstDate(t.openedAt)} ${formatIstTime(t.openedAt)}`,
    `${formatIstDate(t.closedAt)} ${formatIstTime(t.closedAt)}`,
    strategyName(t),
    t.side > 0 ? "Buy" : "Sell",
    t.lots,
    t.entry.toFixed(2),
    t.stop?.toFixed(2) ?? "",
    t.target?.toFixed(2) ?? "",
    t.exit.toFixed(2),
    rOf(t)?.toFixed(2) ?? "",
    t.pnl.toFixed(2),
    reasonOf(t),
  ]);
  return [head, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
}

/**
 * The day-by-day trade history: pick any day (date box, the arrows, a row of the list or a calendar box) and see
 * every trade that closed that IST day, with its totals and each strategy's share.
 */
export function DayHistory({
  trades,
  day,
  setDay,
  now,
}: {
  trades: ClosedTrade[];
  day: number | null;
  setDay: (d: number) => void;
  now: number;
}) {
  const reports = useMemo(() => dayReports(trades), [trades]);
  const [all, setAll] = useState(false);
  const tradingDays = reports.map((r) => r.day);
  const picked = day ?? reports[0]?.day ?? istDayStart(now);
  const rep = reports.find((r) => r.day === picked) ?? null;
  const idx = tradingDays.indexOf(picked);
  // The list holds the newest days; cumulative totals run oldest to newest.
  const cumulative = useMemo(() => {
    let run = 0;
    const m = new Map<number, number>();
    for (const r of [...reports].reverse()) m.set(r.day, (run += r.pnl));
    return m;
  }, [reports]);
  const prevTrading = tradingDays.find((d) => d < picked);
  const nextTrading = [...tradingDays].reverse().find((d) => d > picked);

  const download = () => {
    if (!rep) return;
    const url = URL.createObjectURL(new Blob([csv(rep)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `isobar-trades-${isoDay(rep.day)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Panel
      title="Day-by-day trade history"
      right={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={prevTrading === undefined}
            onClick={() => prevTrading !== undefined && setDay(prevTrading)}
            className="hover:bg-accent grid size-10 place-items-center rounded-lg border disabled:opacity-40"
            aria-label="Previous trading day"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-4 fill-none stroke-current"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M14.5 6l-6 6 6 6" />
            </svg>
          </button>
          <label className="sr-only" htmlFor="history-day">
            Day
          </label>
          <input
            id="history-day"
            type="date"
            value={isoDay(picked)}
            max={isoDay(istDayStart(now))}
            onChange={(e) => e.target.value && setDay(fromIso(e.target.value))}
            className="bg-background num focus-visible:border-ring h-10 rounded-lg border px-2.5 text-[13px] outline-none"
          />
          <button
            type="button"
            disabled={nextTrading === undefined}
            onClick={() => nextTrading !== undefined && setDay(nextTrading)}
            className="hover:bg-accent grid size-10 place-items-center rounded-lg border disabled:opacity-40"
            aria-label="Next trading day"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-4 fill-none stroke-current"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M9.5 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      }
    >
      <div className="grid gap-5" data-testid="day-history">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="m-0 text-[17px] font-semibold">{formatIstDay(picked)}</h3>
          {rep ? (
            <>
              <span className={cn("num text-[17px] font-semibold", tone(rep.pnl))}>{money(rep.pnl)}</span>
              {idx >= 0 && (
                <span className="text-muted-foreground text-[13px]">
                  Trading day {tradingDays.length - idx} of {tradingDays.length} · running total{" "}
                  <span className={tone(cumulative.get(rep.day) ?? 0)}>{money(cumulative.get(rep.day) ?? 0)}</span>
                </span>
              )}
            </>
          ) : (
            <span className="text-muted-foreground text-[13px]">No trades closed this day.</span>
          )}
        </div>

        {rep ? (
          <>
            <div className="grid grid-cols-6 gap-2 @max-[1000px]:grid-cols-3 @max-[480px]:grid-cols-2">
              <Fig label="Trades" value={rep.trades} sub={`${rep.wins} won · ${rep.trades - rep.wins} lost`} />
              <Fig label="Win rate" value={`${Math.round((rep.wins / rep.trades) * 100)}%`} />
              <Fig
                label="Best trade"
                value={<span className="text-up">{rep.best && rep.best.pnl > 0 ? money(rep.best.pnl) : "—"}</span>}
                sub={rep.best && rep.best.pnl > 0 ? strategyName(rep.best) : undefined}
              />
              <Fig
                label="Worst trade"
                value={<span className="text-down">{rep.worst && rep.worst.pnl < 0 ? money(rep.worst.pnl) : "—"}</span>}
                sub={rep.worst && rep.worst.pnl < 0 ? strategyName(rep.worst) : undefined}
              />
              <Fig
                label="Day's high"
                value={<span className="text-up">{money(rep.peak)}</span>}
                sub={`low ${money(rep.low)}`}
              />
              <Fig
                label="Active"
                value={`${formatIstTime(rep.firstEntry)}–${formatIstTime(rep.lastExit)}`}
                sub="first entry to last exit"
              />
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,320px)] gap-5 @max-[900px]:grid-cols-1">
              <div className="min-w-0">
                {rep.path.length >= 2 ? (
                  <LineChart
                    label={`Running P&L through ${formatIstDay(rep.day)}`}
                    times={[rep.firstEntry / 1000, ...rep.path.map((p) => p.time / 1000)]}
                    series={[
                      {
                        label: "Booked",
                        values: [0, ...rep.path.map((p) => p.pnl)],
                        color: "var(--color-primary)",
                        width: 2,
                      },
                    ]}
                    fmt={(v) => money(v)}
                    xLabel={(t) => formatIstTime(t * 1000)}
                    zero
                    height={180}
                  />
                ) : (
                  <p className="text-muted-foreground m-0 text-[13px]">
                    One trade this day, so there is no line to draw.
                  </p>
                )}
              </div>
              <div>
                <div className="text-muted-foreground mb-2 text-xs">By strategy</div>
                <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px]">
                  {rep.byStrategy.map((s) => (
                    <li key={s.strategy} className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate">{s.strategy}</span>
                      <span className="text-muted-foreground text-xs">
                        {s.trades} · {s.wins}W
                      </span>
                      <span className={cn("num w-20 text-right", tone(s.pnl))}>{money(s.pnl)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <TableWrap>
              <table className="w-full min-w-[980px] border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>In</th>
                    <th className={th}>Out</th>
                    <th className={th}>Strategy</th>
                    <th className={th}>Side</th>
                    <th className={cn(th, "text-right")}>Entry</th>
                    <th className={cn(th, "text-right")}>Stop</th>
                    <th className={cn(th, "text-right")}>Target</th>
                    <th className={cn(th, "text-right")}>Exit</th>
                    <th className={cn(th, "text-right")}>R</th>
                    <th className={cn(th, "text-right")}>P&amp;L</th>
                    <th className={th}>Closed by</th>
                    <th className={th}>
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rep.trades_.map((t) => {
                    const r = rOf(t);
                    return (
                      <tr key={t.id}>
                        <td className={cn(td, "num whitespace-nowrap")}>
                          {formatIstTime(t.openedAt)}
                          {istDayStart(t.openedAt) !== rep.day && (
                            <span className="text-muted-foreground block text-[11px]">{formatIstDate(t.openedAt)}</span>
                          )}
                        </td>
                        <td className={cn(td, "num whitespace-nowrap")}>
                          {formatIstTime(t.closedAt)}
                          <span className="text-muted-foreground block text-[11px]">held {held(t)}</span>
                        </td>
                        <td className={cn(td, "max-w-[200px]")}>
                          <div className="truncate">{strategyName(t)}</div>
                          {t.tf && <div className="text-muted-foreground text-[11px] uppercase">{t.tf}</div>}
                        </td>
                        <td className={td}>
                          <Chip tone={t.side > 0 ? "up" : "down"}>{t.side > 0 ? "Buy" : "Sell"}</Chip>
                        </td>
                        <td className={cn(td, "num text-right")}>{formatNumber(t.entry, 2)}</td>
                        <td className={cn(td, "num text-right")}>{t.stop === null ? "—" : formatNumber(t.stop, 2)}</td>
                        <td className={cn(td, "num text-right")}>
                          {t.target === null ? "—" : formatNumber(t.target, 2)}
                        </td>
                        <td className={cn(td, "num text-right")}>{formatNumber(t.exit, 2)}</td>
                        <td className={cn(td, "num text-right", r !== null && tone(r))}>
                          {r === null ? "—" : `${r >= 0 ? "+" : ""}${r.toFixed(2)}`}
                        </td>
                        <td className={cn(td, "num text-right font-medium", tone(t.pnl))}>{money(t.pnl)}</td>
                        <td className={td}>{reasonOf(t)}</td>
                        <td className={td}>
                          <button
                            type="button"
                            className="text-primary min-h-9 text-xs underline underline-offset-2"
                            onClick={() => openTradeDetail(t.id)}
                          >
                            Chart
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={download}
                className="hover:bg-accent min-h-10 rounded-lg border px-3 text-[13px]"
              >
                Download this day (CSV)
              </button>
            </div>
          </>
        ) : (
          <Empty>
            {tradingDays.length
              ? "Pick another day, or one from the list below."
              : "No closed runner trades yet. Each day appears here as its trades close."}
          </Empty>
        )}

        {reports.length > 0 && (
          <div>
            <div className="text-muted-foreground mb-2 text-xs">Every trading day, newest first</div>
            <TableWrap>
              <table className="w-full min-w-[640px] border-collapse text-[13px]" aria-label="Every trading day">
                <thead>
                  <tr>
                    <th className={th}>Day</th>
                    <th className={cn(th, "text-right")}>Trades</th>
                    <th className={cn(th, "text-right")}>Won</th>
                    <th className={cn(th, "text-right")}>Net</th>
                    <th className={th}>Best strategy</th>
                    <th className={cn(th, "text-right")}>Running total</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.slice(0, all ? 400 : 14).map((r) => (
                    <tr key={r.day} className={cn(r.day === picked && "bg-accent")}>
                      <td className={td}>
                        <button
                          type="button"
                          onClick={() => setDay(r.day)}
                          aria-current={r.day === picked ? "date" : undefined}
                          className="min-h-9 text-left font-medium underline-offset-2 hover:underline"
                        >
                          {formatIstDay(r.day)}
                        </button>
                      </td>
                      <td className={cn(td, "num text-right")}>{r.trades}</td>
                      <td className={cn(td, "num text-right")}>{r.wins}</td>
                      <td className={cn(td, "num text-right font-medium", tone(r.pnl))}>{money(r.pnl)}</td>
                      <td className={cn(td, "max-w-[220px] truncate")}>
                        {r.byStrategy[0]?.pnl > 0 ? r.byStrategy[0].strategy : "—"}
                      </td>
                      <td className={cn(td, "num text-right", tone(cumulative.get(r.day) ?? 0))}>
                        {money(cumulative.get(r.day) ?? 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            {reports.length > 14 && (
              <button
                type="button"
                onClick={() => setAll(!all)}
                className="hover:bg-accent mt-3 min-h-10 rounded-lg border px-3 text-[13px]"
              >
                {all ? "Show the last 14 days" : `Show all ${reports.length} days`}
              </button>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

function Fig({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="bg-muted/40 min-w-0 rounded-xl border p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="num mt-0.5 text-[17px] leading-tight font-semibold break-words">{value}</div>
      {sub && <div className="text-muted-foreground truncate text-[11px]">{sub}</div>}
    </div>
  );
}

export { DAY };
