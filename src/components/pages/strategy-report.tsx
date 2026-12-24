"use client";

import { useMemo, useState } from "react";
import {
  Chip,
  Empty,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Seg,
  Stat,
  StatGrid,
  TableWrap,
  td,
  th,
  Toggle,
} from "@/components/shell/page";
import { useDesk } from "@/hooks/use-desk";
import { useNow } from "@/hooks/use-now";
import { RUNNER_TFS, runnerStore, startFresh } from "@/hooks/use-runner";
import type { ClosedTrade } from "@/lib/desk";
import { formatNumber, signed } from "@/lib/format";
import {
  addMonths,
  bucketize,
  dayKey,
  isRunnerTrade,
  istMidnight,
  monthGrid,
  monthKey,
  RUNNER_MAX_TRADES,
  sameMonth,
  strategyDay,
  strategyStats,
  weekKey,
  type Bucket,
  type DayStatus,
  type StrategyStats,
  type Verdict,
} from "@/lib/runner";
import { STRATEGY_NAMES } from "@/lib/strategies";
import { DayHistory } from "./day-history";
import { DeskPlansPanel } from "./desk-plans-panel";
import { RunnerWhere } from "./server-runner-status";
import { formatIstDate, formatIstTime, istDayStart, istFields } from "@/lib/time";
import { cn } from "@/lib/utils";

type View = "daily" | "weekly" | "monthly";
const VIEWS = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
] as const;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const money = (v: number) => signed(v, 2, "$");
/** Short figure for phone-sized calendar boxes: +1.2k. */
const compact = (v: number) => {
  const a = Math.abs(v);
  const s = a >= 1e5 ? `${Math.round(a / 1e3)}k` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}k` : a.toFixed(0);
  return `${v >= 0 ? "+" : "−"}${s}`;
};
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-muted-foreground");
const monthName = (ms: number) => {
  const d = istFields(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const dayNum = (ms: number) => istFields(ms).getUTCDate();
const shortDate = (ms: number) => `${dayNum(ms)} ${MONTHS[istFields(ms).getUTCMonth()]}`;

const VERDICT: Record<Verdict, { label: string; tone: "up" | "down" | "amber" | "blue" | "muted" }> = {
  best: { label: "Best", tone: "up" },
  keep: { label: "Keep", tone: "up" },
  improving: { label: "Improving", tone: "blue" },
  watch: { label: "Watch", tone: "amber" },
  remove: { label: "Consider removing", tone: "down" },
  early: { label: "Too early", tone: "muted" },
  none: { label: "No trades", tone: "muted" },
};
const STATUS: Record<DayStatus, { label: string; tone: "up" | "down" | "amber" | "blue" | "muted" }> = {
  ready: { label: "Trading", tone: "blue" },
  "in-trade": { label: "In a trade", tone: "amber" },
  "done-wins": { label: "Done: 2 wins", tone: "up" },
  "done-losses": { label: "Done: 3 losses", tone: "down" },
  "done-max": { label: "Done: 3 trades", tone: "muted" },
};

export function StrategyReport() {
  const { desk, ready } = useDesk();
  const [runner, setRunner] = runnerStore.use();
  const now = useNow();
  const [view, setView] = useState<View>("daily");
  const [pick, setPick] = useState<string>("all");
  const [monthPick, setMonth] = useState<number | null>(null);
  const [yearPick, setYear] = useState<number | null>(null);
  const [historyDay, setHistoryDay] = useState<number | null>(null);
  const pickDay = (d: number) => {
    setHistoryDay(d);
    document.getElementById("day-history")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const month = monthPick ?? monthKey(now);
  const year = yearPick ?? istFields(now).getUTCFullYear();
  const started = runner.startDay > 0 && now >= runner.startDay;
  const trades = useMemo(
    () => desk.closed.filter((c) => isRunnerTrade(c) && runner.startDay > 0 && c.closedAt >= runner.startDay),
    [desk.closed, runner.startDay],
  );
  const names = useMemo(
    () => [...new Set([...STRATEGY_NAMES, ...trades.map((t) => t.strategy ?? "Unnamed")])],
    [trades],
  );
  const shown = useMemo(() => (pick === "all" ? trades : trades.filter((t) => t.strategy === pick)), [trades, pick]);
  const stats = useMemo(() => strategyStats(trades, names), [trades, names]);

  const net = shown.reduce((a, t) => a + t.pnl, 0);
  const wins = shown.filter((t) => t.pnl > 0).length;
  const days = bucketize(shown, dayKey);
  const best = stats.find((s) => s.verdict === "best");
  const removable = stats.filter((s) => s.verdict === "remove");
  const improving = stats.filter((s) => s.trend === "improving" && s.trades >= 10);

  return (
    <Page>
      <PageHeader
        title="Strategy report"
        subtitle="Each strategy trades on its own; daily, weekly and monthly P&L"
        chip={
          !runner.on ? (
            <Chip tone="muted">Off on this device</Chip>
          ) : started ? (
            <Chip tone="up">Running</Chip>
          ) : (
            <Chip tone="amber">{runner.startDay ? `Starts ${formatIstDate(runner.startDay)}` : "Starting"}</Chip>
          )
        }
      />
      <PaperNotice>
        The runner starts by itself every day and trades gold on the paper account, 0.50 lot a trade, while Isobar is
        open in a browser tab. With no tab open it cannot trade, and setups from that time are missed. It never sends an
        order to a broker.
      </PaperNotice>

      <StatGrid className="@max-[480px]:grid-cols-1">
        <Stat
          label={pick === "all" ? "Net P&L since the start" : `${pick}: net P&L`}
          value={money(net)}
          tone={net > 0 ? "up" : net < 0 ? "down" : undefined}
          sub={runner.startDay ? `Counting from ${formatIstDate(runner.startDay)}, 00:00 IST` : undefined}
        />
        <Stat
          label="Trades"
          value={shown.length}
          sub={shown.length ? `${wins} won, ${shown.length - wins} lost` : "None yet"}
        />
        <Stat
          label="Win rate"
          value={shown.length ? `${Math.round((wins / shown.length) * 100)}%` : "—"}
          sub={
            days.size ? `${[...days.values()].filter((d) => d.pnl > 0).length} of ${days.size} days green` : undefined
          }
        />
        <Stat
          label="Best strategy"
          value={<span className="text-[19px] leading-snug">{best ? best.strategy : "Not yet"}</span>}
          sub={best ? `${money(best.expectancy)} a trade over ${best.trades} trades` : "Needs 10+ trades and a profit"}
          tone={best ? "up" : undefined}
        />
      </StatGrid>

      <Panel
        title="P&L calendar"
        right={
          <>
            <label className="sr-only" htmlFor="report-strategy">
              Strategy
            </label>
            <select
              id="report-strategy"
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="bg-background focus-visible:border-ring h-10 max-w-[220px] min-w-0 rounded-lg border px-2.5 text-[13px] outline-none"
            >
              <option value="all">All strategies</option>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <Seg label="Report period" value={view} options={VIEWS} onChange={setView} />
          </>
        }
      >
        {!ready ? null : view === "monthly" ? (
          <YearGrid year={year} setYear={setYear} trades={shown} now={now} />
        ) : (
          <MonthCalendar
            month={month}
            setMonth={setMonth}
            trades={shown}
            now={now}
            weekly={view === "weekly"}
            onPick={pickDay}
          />
        )}
      </Panel>

      <div id="day-history" className="scroll-mt-20">
        {ready && <DayHistory trades={shown} day={historyDay} setDay={setHistoryDay} now={now} />}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 @max-[1100px]:grid-cols-1">
        <Panel title="What to keep, watch or remove">
          <div className="grid gap-3 text-[13px]">
            <Advice
              label="Best"
              tone="up"
              items={best ? [best] : []}
              empty="None yet: a strategy needs 10 trades and a profit."
            />
            <Advice label="Improving" tone="blue" items={improving} empty="None clearly improving yet." />
            <Advice
              label="Consider removing"
              tone="down"
              items={removable}
              empty="Nothing to remove: no strategy has lost over 20+ trades without improving."
            />
          </div>
        </Panel>
        <TodayPanel now={now} off={runner.off} />
      </div>

      <Panel title="Every strategy">
        <TableWrap>
          <table className="w-full min-w-[860px] border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={th}>Strategy</th>
                <th className={th}>Verdict</th>
                <th className={cn(th, "text-right")}>Trades</th>
                <th className={cn(th, "text-right")}>Win rate</th>
                <th className={cn(th, "text-right")}>Net</th>
                <th className={cn(th, "text-right")}>Per trade</th>
                <th className={cn(th, "text-right")}>Profit factor</th>
                <th className={cn(th, "text-right")}>Worst drop</th>
                <th className={th}>Trend</th>
              </tr>
            </thead>
            <tbody>
              {stats
                .filter((s) => s.trades > 0)
                .map((s) => (
                  <tr key={s.strategy}>
                    <td className={cn(td, "max-w-[220px]")}>
                      <div className="truncate font-medium">{s.strategy}</div>
                      <div className="text-muted-foreground truncate text-xs">{s.why}</div>
                    </td>
                    <td className={td}>
                      <Chip tone={VERDICT[s.verdict].tone} className="max-w-none">
                        {VERDICT[s.verdict].label}
                      </Chip>
                    </td>
                    <td className={cn(td, "num text-right")}>{s.trades}</td>
                    <td className={cn(td, "num text-right")}>{s.trades ? `${Math.round(s.winRate)}%` : "—"}</td>
                    <td className={cn(td, "num text-right", tone(s.net))}>{s.trades ? money(s.net) : "—"}</td>
                    <td className={cn(td, "num text-right", tone(s.expectancy))}>
                      {s.trades ? money(s.expectancy) : "—"}
                    </td>
                    <td className={cn(td, "num text-right")}>
                      {s.profitFactor === null ? (s.trades ? "No losses" : "—") : s.profitFactor.toFixed(2)}
                    </td>
                    <td className={cn(td, "num text-right")}>
                      {s.trades ? `$${formatNumber(s.maxDrawdown, 0)}` : "—"}
                    </td>
                    <td className={td}>
                      <TrendLabel s={s} />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </TableWrap>
        {stats.some((s) => s.trades === 0) && (
          <p className="text-muted-foreground m-0 mt-3 text-[13px]">
            No trades yet:{" "}
            {stats
              .filter((s) => s.trades === 0)
              .map((s) => s.strategy)
              .join(", ")}
            .
          </p>
        )}
        <Note>
          How the verdicts work. <b>Too early</b> under 10 trades. <b>Keep</b>: in profit with a profit factor of 1.2 or
          more (wins at least 1.2× losses). <b>Best</b>: the kept strategy with the highest average per trade.{" "}
          <b>Improving</b>: its later half of trades averages clearly more than its earlier half.{" "}
          <b>Consider removing</b>: losing after 20 or more trades, profit factor under 0.9, and not improving.
          Everything else is <b>Watch</b>. New strategies appear here and start trading by themselves.
        </Note>
      </Panel>

      <RunnerPanel runner={runner} setRunner={setRunner} names={names} />
    </Page>
  );
}

function TrendLabel({ s }: { s: StrategyStats }) {
  if (!s.trend) return <span className="text-muted-foreground">—</span>;
  const map = {
    improving: ["text-up", "↗ Improving"],
    worsening: ["text-down", "↘ Getting worse"],
    steady: ["text-muted-foreground", "→ Steady"],
  } as const;
  const [c, label] = map[s.trend];
  return <span className={cn("whitespace-nowrap", c)}>{label}</span>;
}

function Advice({
  label,
  tone: t,
  items,
  empty,
}: {
  label: string;
  tone: "up" | "down" | "blue";
  items: StrategyStats[];
  empty: string;
}) {
  return (
    <div className="grid gap-1.5">
      <div>
        <Chip tone={t}>{label}</Chip>
      </div>
      {items.length ? (
        <ul className="m-0 grid list-none gap-1 p-0">
          {items.map((s) => (
            <li key={s.strategy} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{s.strategy}</span>
              <span className="text-muted-foreground num text-xs">
                {s.trades} trades · {money(s.net)} · {Math.round(s.winRate)}% won
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground m-0">{empty}</p>
      )}
    </div>
  );
}

function MonthCalendar({
  month,
  setMonth,
  trades,
  now,
  weekly,
  onPick,
}: {
  month: number;
  setMonth: (m: number) => void;
  trades: ClosedTrade[];
  now: number;
  weekly: boolean;
  /** Opens a day in the day-by-day history. */
  onPick?: (day: number) => void;
}) {
  const days = bucketize(trades, dayKey);
  const weeks = bucketize(trades, weekKey);
  const grid = monthGrid(month);
  const today = istDayStart(now);
  const monthTotal = trades.filter((t) => sameMonth(t.closedAt, month)).reduce((a, t) => a + t.pnl, 0);
  return (
    <div className="grid gap-3">
      <Nav
        label={monthName(month)}
        total={monthTotal}
        prev={() => setMonth(addMonths(month, -1))}
        next={() => setMonth(addMonths(month, 1))}
        what="month"
      />
      {weekly ? (
        <WeekList grid={grid} days={days} weeks={weeks} month={month} today={today} />
      ) : (
        <div className="grid grid-cols-7 gap-1.5" role="table" aria-label={`P&L by day, ${monthName(month)}`}>
          <div role="row" className="contents">
            {WEEKDAYS.map((w) => (
              <div key={w} role="columnheader" className="text-muted-foreground py-1 text-center text-xs">
                {w}
              </div>
            ))}
          </div>
          {grid.map((week) => (
            <div role="row" className="contents" key={week[0]}>
              {week.map((d) => {
                const b = days.get(d);
                return (
                  <div
                    role="cell"
                    key={d}
                    className={cn(
                      "relative flex min-h-[78px] min-w-0 flex-col items-start gap-0.5 overflow-hidden rounded-lg border p-2 @max-[640px]:min-h-[56px] @max-[640px]:p-1",
                      !sameMonth(d, month) && "opacity-35",
                      dayTone(b?.pnl),
                      d === today && "ring-primary ring-2",
                    )}
                    aria-label={`${formatIstDate(d)}: ${b ? `${money(b.pnl)}, ${b.trades} trades` : "no trades"}`}
                  >
                    <span className="text-muted-foreground num text-xs">{dayNum(d)}</span>
                    {b && onPick && (
                      <button
                        type="button"
                        onClick={() => onPick(d)}
                        className="focus-visible:ring-ring absolute inset-0 rounded-lg focus-visible:ring-2 focus-visible:outline-none"
                        aria-label={`Open ${formatIstDate(d)} in the day-by-day history`}
                      />
                    )}
                    {b && (
                      <>
                        <span className={cn("num w-full text-sm font-medium whitespace-nowrap", tone(b.pnl))}>
                          <span className="@max-[640px]:hidden">{money(b.pnl)}</span>
                          <span className="hidden text-[11px] tracking-tight @max-[640px]:inline">
                            {compact(b.pnl)}
                          </span>
                        </span>
                        <span className="text-muted-foreground w-full truncate text-xs @max-[900px]:hidden">
                          {b.trades} trade{b.trades === 1 ? "" : "s"} · {b.wins}W
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {!trades.length && (
        <p className="text-muted-foreground m-0 text-[13px]">
          No closed runner trades yet. Days fill in green or red as trades close.
        </p>
      )}
    </div>
  );
}

const dayTone = (pnl: number | undefined) =>
  pnl === undefined ? "bg-muted/50" : pnl > 0 ? "border-up/30 bg-up/8" : pnl < 0 ? "border-down/30 bg-down/8" : "";

/** The weekly view: one row per week, its total, and a strip of its seven days. */
function WeekList({
  grid,
  days,
  weeks,
  month,
  today,
}: {
  grid: number[][];
  days: Map<number, Bucket>;
  weeks: Map<number, Bucket>;
  month: number;
  today: number;
}) {
  return (
    <ul className="m-0 grid list-none gap-2 p-0" aria-label={`P&L by week, ${monthName(month)}`}>
      {grid.map((week) => {
        const wk = weeks.get(week[0]);
        return (
          <li
            key={week[0]}
            className={cn(
              "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-3 @max-[640px]:px-3",
              dayTone(wk?.pnl),
              week.includes(today) && "ring-primary ring-2",
            )}
          >
            <div className="min-w-0">
              <div className="text-sm font-medium">
                {shortDate(week[0])} – {shortDate(week[6])}
              </div>
              <div className="text-muted-foreground text-xs">
                {wk
                  ? `${wk.trades} trade${wk.trades === 1 ? "" : "s"} · ${Math.round((wk.wins / wk.trades) * 100)}% won`
                  : "No trades"}
              </div>
            </div>
            <span
              className={cn(
                "num text-base font-semibold whitespace-nowrap",
                wk ? tone(wk.pnl) : "text-muted-foreground",
              )}
            >
              {wk ? money(wk.pnl) : "—"}
            </span>
            <div className="col-span-2 grid grid-cols-7 gap-1" aria-hidden>
              {week.map((d, i) => {
                const b = days.get(d);
                return (
                  <div key={d} className="grid justify-items-center gap-0.5">
                    <span className="text-muted-foreground text-[11px]">{WEEKDAYS[i].slice(0, 2)}</span>
                    <span
                      className={cn(
                        "h-1.5 w-full rounded-full",
                        !b ? "bg-muted" : b.pnl > 0 ? "bg-up" : b.pnl < 0 ? "bg-down" : "bg-muted-foreground",
                      )}
                    />
                  </div>
                );
              })}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function YearGrid({
  year,
  setYear,
  trades,
  now,
}: {
  year: number;
  setYear: (y: number) => void;
  trades: ClosedTrade[];
  now: number;
}) {
  const months = bucketize(trades, monthKey);
  const keys = Array.from({ length: 12 }, (_, i) => istMidnight(year, i, 1));
  const total = keys.reduce((a, k) => a + (months.get(k)?.pnl ?? 0), 0);
  const thisMonth = monthKey(now);
  return (
    <div className="grid gap-3">
      <Nav
        label={String(year)}
        total={total}
        prev={() => setYear(year - 1)}
        next={() => setYear(year + 1)}
        what="year"
      />
      <div className="grid grid-cols-4 gap-2 @max-[760px]:grid-cols-3 @max-[480px]:grid-cols-2">
        {keys.map((k, i) => {
          const b = months.get(k);
          return (
            <div
              key={k}
              className={cn(
                "grid min-h-[92px] min-w-0 content-start gap-1 rounded-lg border p-3",
                b && b.pnl > 0 && "border-up/30 bg-up/8",
                b && b.pnl < 0 && "border-down/30 bg-down/8",
                !b && "bg-muted/50",
                k === thisMonth && "ring-primary ring-2",
              )}
            >
              <span className="text-muted-foreground text-xs">{MONTHS[i]}</span>
              <span className={cn("num truncate text-base font-medium", b ? tone(b.pnl) : "text-muted-foreground")}>
                {b ? money(b.pnl) : "—"}
              </span>
              {b && (
                <span className="text-muted-foreground truncate text-xs">
                  {b.trades} trades · {Math.round((b.wins / b.trades) * 100)}% won
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Nav({
  label,
  total,
  prev,
  next,
  what,
}: {
  label: string;
  total: number;
  prev: () => void;
  next: () => void;
  what: string;
}) {
  const btn = "hover:bg-accent inline-flex size-10 items-center justify-center rounded-lg border text-base";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={btn} onClick={prev} aria-label={`Previous ${what}`}>
        ‹
      </button>
      <b className="min-w-[96px] text-center text-sm font-semibold">{label}</b>
      <button type="button" className={btn} onClick={next} aria-label={`Next ${what}`}>
        ›
      </button>
      <span className={cn("num ml-auto text-sm font-medium", tone(total))}>
        {total ? money(total) : "$0.00"}
        <span className="text-muted-foreground ml-1.5 font-normal">this {what}</span>
      </span>
    </div>
  );
}

function TodayPanel({ now, off }: { now: number; off: string[] }) {
  const { desk } = useDesk();
  const rows = useMemo(
    () =>
      STRATEGY_NAMES.filter((n) => !off.includes(n))
        .map((n) => strategyDay(desk, n, now))
        .sort((a, b) => b.taken - a.taken || a.strategy.localeCompare(b.strategy)),
    [desk, now, off],
  );
  const active = rows.filter((r) => r.taken > 0);
  return (
    <Panel
      title="Today"
      right={
        <Chip>
          {active.length} of {rows.length} strategies traded
        </Chip>
      }
    >
      {!active.length ? (
        <Empty>No runner trades today yet. Each strategy may take up to {RUNNER_MAX_TRADES}.</Empty>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {active.map((r) => (
            <li
              key={r.strategy}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b pb-2 text-[13px] last:border-0"
            >
              <span className="min-w-0 flex-1 basis-40 truncate font-medium">{r.strategy}</span>
              <span className="flex gap-1" aria-label={`Results: ${r.results.join(", ") || "none yet"}`}>
                {Array.from({ length: RUNNER_MAX_TRADES }, (_, i) => (
                  <span
                    key={i}
                    className={cn(
                      "size-2.5 rounded-full border",
                      r.results[i] === "win" && "bg-up border-up",
                      r.results[i] === "loss" && "bg-down border-down",
                      !r.results[i] && i < r.taken && "border-amber bg-amber/40",
                    )}
                  />
                ))}
              </span>
              <span className={cn("num w-20 text-right", tone(r.pnl))}>{money(r.pnl)}</span>
              <Chip tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Chip>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function RunnerPanel({
  runner,
  setRunner,
  names,
}: {
  runner: ReturnType<typeof runnerStore.get>;
  setRunner: (fn: (r: ReturnType<typeof runnerStore.get>) => ReturnType<typeof runnerStore.get>) => void;
  names: string[];
}) {
  const toggle = (n: string, on: boolean) =>
    setRunner((r) => ({ ...r, off: on ? r.off.filter((x) => x !== n) : [...r.off, n] }));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 @max-[1100px]:grid-cols-1">
      <Panel title="Runner rules and settings">
        <ul className="text-soft-foreground m-0 grid list-disc gap-1.5 pl-5 text-[13px]">
          <li>
            Every strategy trades gold on its own: up to three trades a day, one at a time, 0.50 lot each. The desk
            plans size each trade by risk instead (below).
          </li>
          <li>Entries and exits are automatic: a new setup opens a trade, its stop or target closes it.</li>
          <li>
            In this browser, it trades while a tab is open; opening one picks up setups from the last two bars that
            price has not yet run through. On the server, it checks every few minutes with no tab open, and its stops
            and targets close on 5M bars.
          </li>
          <li>
            Liquidity Sweep + MSS and the previous-day reversal always read 5M bars for their entry, whatever the
            timeframe below; the other strategies use the timeframe below.
          </li>
          <li>Two wins in a row: that strategy stops for the day; no third trade.</li>
          <li>
            Three losses: that strategy stops for the day (a desk plan stops after its own number, two by default). The
            others keep going.
          </li>
          <li>
            The risk guard&apos;s lock, pause and stop still block new entries. Days run midnight to midnight IST.
          </li>
        </ul>
        <div className="mt-4 grid gap-3">
          <Toggle
            checked={runner.on}
            onChange={(v) => setRunner((r) => ({ ...r, on: v }))}
            label={
              runner.where === "server"
                ? "Run the strategies (on the server, with or without a tab open)"
                : "Run the strategies in this browser (keep it on for one device only)"
            }
          />
          <RunnerWhere />
          <div className="flex flex-wrap items-center gap-3 text-[13px]">
            <span>Timeframe</span>
            <Seg
              label="Runner timeframe"
              value={runner.tf}
              options={RUNNER_TFS.map((t) => ({ id: t, label: t === "1h" ? "1H" : t }))}
              onChange={(tf) => setRunner((r) => ({ ...r, tf }))}
            />
          </div>
          <button
            type="button"
            className="min-h-10 justify-self-start rounded-lg border px-4 text-sm"
            onClick={() => {
              if (
                confirm(
                  "Stop paper trading now and count P&L from zero again from tomorrow? Past trades stay in the journal.",
                )
              )
                startFresh();
            }}
          >
            Start again from tomorrow
          </button>
        </div>
        <Note>
          {runner.startDay
            ? `P&L on the account and in this report counts from ${formatIstDate(runner.startDay)}, 00:00 IST. Earlier trades stay in the journal.`
            : "Starting…"}
        </Note>
      </Panel>
      <Panel
        title="Strategies in the runner"
        right={<Chip>{names.length - runner.off.filter((n) => names.includes(n)).length} on</Chip>}
      >
        <div className="grid grid-cols-2 gap-x-4 @max-[640px]:grid-cols-1">
          {names.map((n) => (
            <Toggle key={n} checked={!runner.off.includes(n)} onChange={(v) => toggle(n, v)} label={n} />
          ))}
        </div>
        <RunnerLog log={runner.log} />
      </Panel>
      <DeskPlansPanel />
    </div>
  );
}

function RunnerLog({ log }: { log: ReturnType<typeof runnerStore.get>["log"] }) {
  return (
    <details className="mt-4 text-[13px]">
      <summary className="text-muted-foreground min-h-10 cursor-pointer py-2">Activity ({log.length})</summary>
      {log.length ? (
        <ul className="m-0 grid max-h-72 list-none gap-1.5 overflow-y-auto p-0">
          {log.slice(0, 80).map((l, i) => (
            <li key={i} className="flex gap-2">
              <span className="num text-muted-foreground flex-none text-xs">{formatIstTime(l.time)}</span>
              <span className={cn("min-w-0", l.level === "error" && "text-down", l.level === "warn" && "text-amber")}>
                {l.msg}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground m-0">Nothing yet.</p>
      )}
    </details>
  );
}
