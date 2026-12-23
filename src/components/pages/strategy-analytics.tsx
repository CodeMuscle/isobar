"use client";

import Link from "next/link";
import {
  Chip,
  Empty,
  Note,
  Page,
  PageHeader,
  PaperNotice,
  Panel,
  Stat,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { LineChart } from "@/components/shell/line-chart";
import { primarySession, SESSION_LABEL, stats, strategyOf, equityCurve, type Stats } from "@/lib/account";
import type { ClosedTrade } from "@/lib/desk";
import { formatNumber, signed } from "@/lib/format";
import { formatIstDay } from "@/lib/time";
import { cn } from "@/lib/utils";
import { PAPER_LOTS } from "@/lib/sequence";
import { PLAYBOOK_NAMES, SCANNER_NAMES, SCANNER_PLANS } from "@/lib/strategies/catalog";
import { DESK_PLAN_NAMES, DESK_PLAN_TEXT, isDeskPlan } from "@/lib/strategies/desk-plans";
import { PLAN_BY_NAME } from "@/lib/strategies/gold-setups";
import { usePerfFilter } from "./perf-filter";
import { StrategyChart } from "./strategy-chart";

export const money = (v: number) => signed(v, 2, "$");
export const pf = (v: number | null) => (v === null ? "—" : v === Infinity ? "∞" : v.toFixed(2));
export const rr = (v: number | null) => (v === null ? "—" : `1:${v.toFixed(1)}`);
const MIN_RANKED = 5;

/** What each strategy trades on, shown under its name. */
function planOf(name: string, ts: ClosedTrade[]): string {
  if (PLAN_BY_NAME[name]) return PLAN_BY_NAME[name];
  if (SCANNER_PLANS[name]) return SCANNER_PLANS[name];
  if (isDeskPlan(name)) return DESK_PLAN_TEXT[name];
  if (name === "Manual") return "Your own entries";
  const tfs = [...new Set(ts.map((t) => t.tf).filter(Boolean))].map((t) => t!.toUpperCase());
  const avg = stats(ts, 0).avgRR;
  return [tfs.length ? `${tfs.join(", ")} entries` : "From your journal", avg !== null ? `Avg target ${rr(avg)}` : null]
    .filter(Boolean)
    .join(" · ");
}

export function StrategyAnalytics() {
  const { trades, all, gold, other, controls, settings, ready, strategy, setStrategy } = usePerfFilter();
  const picked = strategy === "all" ? null : strategy;
  const s = stats(trades, settings.startBalance);
  // A single strategy's curve is its running P/L from $0; all strategies show account equity.
  const base = picked ? 0 : settings.startBalance;
  const curve = equityCurve(trades, base);

  // Every strategy shows, with or without trades: the playbook first, then the scanner's, then your own.
  const ever = new Set(gold.map(strategyOf));
  const row = (name: string) => {
    const ts = all.filter((t) => strategyOf(t) === name);
    return { name, ts, s: stats(ts, settings.startBalance), plan: planOf(name, ts), ever: ever.has(name) };
  };
  const groups = [
    { id: "playbook", label: "Your playbook", rows: PLAYBOOK_NAMES.map(row) },
    { id: "plans", label: "Desk plans", rows: DESK_PLAN_NAMES.map(row) },
    { id: "scanner", label: "Scanner strategies", rows: SCANNER_NAMES.map(row) },
    { id: "own", label: "Your own and imported", rows: other.map(row) },
  ].filter((g) => g.rows.length);
  const by = groups.flatMap((g) => g.rows);
  const ranked = by
    .filter((x) => x.s.trades >= MIN_RANKED)
    .sort((a, b) => (b.s.expectancy ?? 0) - (a.s.expectancy ?? 0));
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : null;
  const pickedRow = picked ? by.find((x) => x.name === picked) : null;
  const toggle = (name: string) => setStrategy(picked === name ? "all" : name);

  return (
    <Page>
      <PageHeader title="Strategy analytics" subtitle="Gold trades · paper account" />
      <PaperNotice />
      <Panel>{controls}</Panel>

      <Panel
        title="Strategies"
        right={
          picked ? (
            <a href="#strategy-chart" className="text-primary text-[13px] no-underline hover:underline">
              {picked} chart ↓
            </a>
          ) : (
            <span className="text-muted-foreground text-xs">Pick one to filter and chart it</span>
          )
        }
      >
        <div className="grid gap-5" data-testid="strategy-cards">
          {groups.map((g) => {
            const compact = g.id === "scanner";
            const withTrades = g.rows.filter((x) => x.s.trades).length;
            return (
              <section key={g.id} aria-label={g.label} data-testid={`strategy-group-${g.id}`}>
                <h3 className="text-muted-foreground m-0 mb-2 text-[13px] font-medium">
                  {g.label} · {g.rows.length}
                  {compact && (
                    <span className="font-normal tracking-normal normal-case">
                      {" "}
                      · {withTrades ? `${withTrades} with trades in this range` : "run on Signals and the bot"}
                    </span>
                  )}
                </h3>
                <div
                  className={cn(
                    "grid gap-3",
                    compact
                      ? "grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2 @max-[560px]:grid-cols-2"
                      : "grid-cols-[repeat(auto-fill,minmax(230px,1fr))]",
                  )}
                >
                  {g.rows.map((x) => (
                    <button
                      key={x.name}
                      type="button"
                      aria-pressed={picked === x.name}
                      onClick={() => toggle(x.name)}
                      className={cn(
                        "bg-muted hover:border-primary/60 flex min-h-11 min-w-0 flex-col items-start gap-0.5 rounded-xl border text-left",
                        compact ? "px-3 py-2.5" : "px-4 py-3",
                        picked === x.name && "border-primary",
                      )}
                    >
                      <b className={cn("font-semibold", compact ? "text-[13.5px]" : "text-[15px]")}>{x.name}</b>
                      <span className={cn("text-muted-foreground", compact ? "text-[11.5px]" : "text-[12.5px]")}>
                        {x.plan}
                      </span>
                      <span className={cn("text-muted-foreground mt-1", compact ? "text-[11.5px]" : "text-[12.5px]")}>
                        {x.s.trades ? (
                          <>
                            {x.s.trades} trade{x.s.trades === 1 ? "" : "s"} · {Math.round(x.s.winRate ?? 0)}% won ·{" "}
                            <b className={cn("num font-semibold", x.s.net >= 0 ? "text-up" : "text-down")}>
                              {money(x.s.net)}
                            </b>
                          </>
                        ) : x.ever ? (
                          "No closed trades in this range"
                        ) : (
                          "No trades yet"
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </Panel>

      {!ready ? null : trades.length === 0 ? (
        <Panel>
          <Empty>
            {picked
              ? `No closed ${picked} trades in this range. They appear as the bot, a signal or you close paper trades on this setup.`
              : "No closed gold trades in this range. Trades appear here as the bot, signals or you close paper positions. You can also import a CSV in the Journal."}
          </Empty>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-6 gap-6 @max-[1300px]:grid-cols-4 @max-[900px]:grid-cols-3 @max-[560px]:grid-cols-2">
            <Stat label="Total trades" value={s.trades} sub="Closed in range" />
            <Stat
              label="Winning trades"
              value={s.wins}
              tone="up"
              sub={s.avgWin !== null ? `Average win $${formatNumber(s.avgWin, 2)}` : "—"}
            />
            <Stat
              label="Losing trades"
              value={s.losses}
              tone="down"
              sub={s.avgLoss !== null ? `Average loss $${formatNumber(s.avgLoss, 2)}` : "—"}
            />
            <Stat
              label="Win rate"
              value={s.winRate !== null ? `${Math.round(s.winRate)}%` : "—"}
              sub={`${s.wins} of ${s.trades}`}
            />
            <Stat label="Net profit" value={money(s.net)} tone={s.net >= 0 ? "up" : "down"} />
            <Stat label="Gross profit" value={`$${formatNumber(s.grossProfit, 2)}`} tone="up" />
            <Stat label="Gross loss" value={money(-s.grossLoss)} tone={s.grossLoss > 0 ? "down" : undefined} />
            <Stat
              label="Profit factor"
              value={pf(s.profitFactor)}
              tone={s.profitFactor === null ? undefined : s.profitFactor >= 1 ? "up" : "down"}
              sub="Gross profit ÷ gross loss"
            />
            <Stat label="Average R:R" value={rr(s.avgRR)} sub="Planned at entry" />
            <Stat
              label="Maximum drawdown"
              value={money(-s.maxDD)}
              tone={s.maxDD > 0 ? "down" : undefined}
              sub={picked ? "From peak closed P/L" : `${s.maxDDPct.toFixed(1)}% from peak equity`}
            />
            <Stat
              label="Expectancy per trade"
              value={s.expectancy !== null ? money(s.expectancy) : "—"}
              tone={(s.expectancy ?? 0) >= 0 ? "up" : "down"}
              sub={s.expectancyR !== null ? `${signed(s.expectancyR, 2)}R per trade` : "Needs stops to measure R"}
            />
            <Stat label="Lot size" value={`${formatNumber(PAPER_LOTS, 2)} lot`} sub="Every paper trade" />
          </div>

          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 @max-[1000px]:grid-cols-1">
            <Panel
              title="Equity curve"
              right={
                <span className="text-muted-foreground text-xs">
                  {curve.length
                    ? `${formatIstDay(curve[0].time)} to ${formatIstDay(curve[curve.length - 1].time)}`
                    : ""}
                </span>
              }
            >
              <LineChart
                label={picked ? `Running P/L of ${picked}` : "Equity after each closed trade"}
                height={240}
                times={[
                  trades.length ? Math.min(...trades.map((t) => t.closedAt)) / 1000 - 1 : 0,
                  ...curve.map((c) => c.time / 1000),
                ]}
                fmt={(v) => `$${Math.round(v).toLocaleString("en-US")}`}
                series={[
                  {
                    label: picked ? "P/L" : "Equity",
                    values: [base, ...curve.map((c) => c.equity)],
                    color: s.net >= 0 ? "var(--color-up)" : "var(--color-down)",
                    width: 2,
                  },
                ]}
                hlines={[{ value: base, label: picked ? "$0" : "Start", tone: "muted" }]}
              />
              <Note>
                {picked
                  ? `Running profit and loss of ${picked} after each closed trade.`
                  : "Account equity after each closed trade, from the starting balance."}
              </Note>
            </Panel>
            <Panel title={picked ? "This strategy" : "Which strategy works best"}>
              {pickedRow ? (
                <div className="grid gap-3 text-[13px]">
                  <div>
                    <b
                      className={cn(
                        "block text-[22px] font-bold",
                        (pickedRow.s.expectancy ?? 0) >= 0 ? "text-up" : "text-down",
                      )}
                    >
                      {pickedRow.name}
                    </b>
                    <span className="text-muted-foreground block text-xs">{pickedRow.plan}</span>
                    <span className="text-muted-foreground text-xs">
                      {line(pickedRow.s)}
                      {pickedRow.s.trades < MIN_RANKED ? ` · only ${pickedRow.s.trades} trades, so a rough read` : ""}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground text-xs">Where it can improve</span>
                    <ul className="m-0 mt-1 grid gap-1 pl-4">
                      {advice(pickedRow.ts, pickedRow.s).map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </div>
                  <Link href="/rulebook" className="text-primary text-[13px] hover:underline">
                    Open the strategy rulebook
                  </Link>
                </div>
              ) : best ? (
                <div className="grid gap-3 text-[13px]">
                  <div className="bg-muted rounded-xl border px-3.5 py-3">
                    <span className="text-muted-foreground text-xs">Best performer</span>
                    <b className="text-up block text-[22px] font-bold">{best.name}</b>
                    <span className="text-muted-foreground block text-xs">{best.plan}</span>
                    <span className="text-muted-foreground text-xs">{line(best.s)}</span>
                  </div>
                  {worst && (worst.s.expectancy ?? 0) < (best.s.expectancy ?? 0) && (
                    <div className="bg-muted rounded-xl border px-3.5 py-3">
                      <span className="text-muted-foreground text-xs">Needs improvement</span>
                      <b className="text-down block text-[22px] font-bold">{worst.name}</b>
                      <span className="text-muted-foreground block text-xs">{worst.plan}</span>
                      <span className="text-muted-foreground text-xs">{line(worst.s)}</span>
                      <ul className="m-0 mt-2 grid gap-1 pl-4">
                        {advice(worst.ts, worst.s).map((a) => (
                          <li key={a}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <Link href="/rulebook" className="text-primary text-[13px] hover:underline">
                    Open the strategy rulebook
                  </Link>
                </div>
              ) : (
                <p className="text-muted-foreground m-0 text-[13px]">
                  A strategy needs at least {MIN_RANKED} closed trades in the range to be ranked. Try a longer range.
                </p>
              )}
            </Panel>
          </div>

          <Panel title="By strategy">
            <TableWrap>
              <table className="num w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    {[
                      "Strategy",
                      "Trades",
                      "Win rate",
                      "Net",
                      "Profit factor",
                      "Avg R:R",
                      "Expectancy",
                      "Max DD",
                      "",
                    ].map((h, i) => (
                      <th key={h} className={cn(th, i >= 1 && i <= 7 && "text-right")}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {by
                    .filter((x) => x.s.trades && (!picked || x.name === picked))
                    .sort(
                      (a, b) =>
                        (b.s.trades >= MIN_RANKED ? 1 : 0) - (a.s.trades >= MIN_RANKED ? 1 : 0) ||
                        (b.s.expectancy ?? 0) - (a.s.expectancy ?? 0),
                    )
                    .map((x) => (
                      <tr
                        key={x.name}
                        onClick={() => toggle(x.name)}
                        className={cn("hover:bg-muted/60 cursor-pointer", picked === x.name && "bg-primary/7")}
                      >
                        <td className={cn(td, "min-w-[190px] font-sans")}>
                          <button
                            type="button"
                            className="text-left"
                            onClick={(e) => (e.stopPropagation(), toggle(x.name))}
                            aria-pressed={picked === x.name}
                          >
                            <span className="block">{x.name}</span>
                            <span className="text-muted-foreground block text-xs">{x.plan}</span>
                          </button>
                        </td>
                        <td className={cn(td, "text-right")}>{x.s.trades}</td>
                        <td className={cn(td, "text-right")}>
                          {x.s.winRate !== null ? `${Math.round(x.s.winRate)}%` : "—"}
                        </td>
                        <td className={cn(td, "text-right", x.s.net >= 0 ? "text-up" : "text-down")}>
                          {money(x.s.net)}
                        </td>
                        <td className={cn(td, "text-right")}>{pf(x.s.profitFactor)}</td>
                        <td className={cn(td, "text-right")}>{rr(x.s.avgRR)}</td>
                        <td className={cn(td, "text-right")}>
                          {x.s.expectancy !== null ? money(x.s.expectancy) : "—"}
                        </td>
                        <td className={cn(td, "text-right")}>{money(-x.s.maxDD)}</td>
                        <td className={td}>
                          {x === best ? (
                            <Chip tone="up">Best</Chip>
                          ) : x === worst && (x.s.expectancy ?? 0) < (best?.s.expectancy ?? 0) ? (
                            <Chip tone="down">Needs work</Chip>
                          ) : x.s.trades < MIN_RANKED ? (
                            <Chip>Too few trades</Chip>
                          ) : x.s.net >= 0 ? (
                            <Chip tone="up">Profitable</Chip>
                          ) : (
                            <Chip tone="down">Losing</Chip>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </TableWrap>
            <Note>
              Ranked by expectancy per trade. Strategies need at least {MIN_RANKED} trades in the range to be ranked.
              Click a strategy to filter the page and chart its trades below.
            </Note>
          </Panel>
        </>
      )}

      {picked ? (
        <StrategyChart strategy={picked} trades={gold.filter((t) => strategyOf(t) === picked)} />
      ) : (
        <Panel title="Strategy chart">
          <Empty>Pick a strategy above to see its live setup and its paper trades on the gold chart.</Empty>
        </Panel>
      )}
    </Page>
  );
}

function line(s: Stats) {
  return `${s.expectancy !== null ? money(s.expectancy) : "—"} per trade · ${s.winRate !== null ? Math.round(s.winRate) : "—"}% win rate · profit factor ${pf(s.profitFactor)}`;
}

/** Plain suggestions for a weak strategy, from its own trades. */
function advice(ts: ClosedTrade[], s: Stats): string[] {
  const out: string[] = [];
  if (s.avgWin && s.avgLoss && s.winRate !== null) {
    const need = (s.avgLoss / (s.avgWin + s.avgLoss)) * 100;
    if (s.winRate < need)
      out.push(
        `Win rate ${Math.round(s.winRate)}% is under the ${Math.round(need)}% its average win and loss need to break even. Tighter entry rules or a wider target would help.`,
      );
  }
  const bySession = new Map<string, { n: number; pnl: number }>();
  for (const t of ts) {
    const k = SESSION_LABEL[primarySession(t.openedAt)];
    const v = bySession.get(k) ?? { n: 0, pnl: 0 };
    bySession.set(k, { n: v.n + 1, pnl: v.pnl + t.pnl });
  }
  const worstS = [...bySession.entries()].sort((a, b) => a[1].pnl - b[1].pnl)[0];
  if (worstS && worstS[1].pnl < 0)
    out.push(
      `It loses most in the ${worstS[0]} session: ${money(worstS[1].pnl)} over ${worstS[1].n} trades. A session filter would skip those.`,
    );
  const stops = ts.filter((t) => t.reason === "stop").length;
  if (ts.length && stops / ts.length > 0.6)
    out.push(
      `${Math.round((stops / ts.length) * 100)}% of trades hit the stop. Check the stop placement and the confirmation rule.`,
    );
  if (!out.length) out.push("No single cause stands out; give it more trades before changing the rules.");
  return out;
}
