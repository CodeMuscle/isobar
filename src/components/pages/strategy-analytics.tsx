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
import { usePerfFilter } from "./perf-filter";

export const money = (v: number) => signed(v, 2, "$");
export const pf = (v: number | null) => (v === null ? "—" : v === Infinity ? "∞" : v.toFixed(2));
export const rr = (v: number | null) => (v === null ? "—" : `1:${v.toFixed(1)}`);
const MIN_RANKED = 5;

export function StrategyAnalytics() {
  const { trades, all, controls, settings, ready } = usePerfFilter();
  const s = stats(trades, settings.startBalance);
  const curve = equityCurve(trades, settings.startBalance);

  const by = [...new Set(all.map(strategyOf))].map((name) => {
    const ts = all.filter((t) => strategyOf(t) === name);
    return { name, ts, s: stats(ts, settings.startBalance) };
  });
  const ranked = by
    .filter((x) => x.s.trades >= MIN_RANKED)
    .sort((a, b) => (b.s.expectancy ?? 0) - (a.s.expectancy ?? 0));
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : null;

  return (
    <Page>
      <PageHeader title="Strategy analytics" subtitle="Closed trades · paper account" />
      <PaperNotice />
      {controls}
      {!ready ? null : trades.length === 0 ? (
        <Panel>
          <Empty>
            No closed trades in this range. Trades appear here as the bot, signals or you close paper positions. You can
            also import a CSV in the Journal.
          </Empty>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-5 gap-3 @max-[1200px]:grid-cols-3 @max-[560px]:grid-cols-2">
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
            <Stat
              label="Net profit"
              value={money(s.net)}
              tone={s.net >= 0 ? "up" : "down"}
              sub={`Gross ${money(s.grossProfit)} / ${money(-s.grossLoss)}`}
            />
            <Stat label="Profit factor" value={pf(s.profitFactor)} sub="Gross profit ÷ gross loss" />
            <Stat label="Average R:R" value={rr(s.avgRR)} sub="Planned at entry" />
            <Stat
              label="Maximum drawdown"
              value={money(-s.maxDD)}
              tone={s.maxDD > 0 ? "down" : undefined}
              sub={`${s.maxDDPct.toFixed(1)}% from peak equity`}
            />
            <Stat
              label="Expectancy per trade"
              value={s.expectancy !== null ? money(s.expectancy) : "—"}
              tone={(s.expectancy ?? 0) >= 0 ? "up" : "down"}
              sub={s.expectancyR !== null ? `${signed(s.expectancyR, 2)}R per trade` : "Needs stops to measure R"}
            />
          </div>

          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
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
                label="Equity after each closed trade"
                height={240}
                times={[
                  trades.length ? Math.min(...trades.map((t) => t.closedAt)) / 1000 - 1 : 0,
                  ...curve.map((c) => c.time / 1000),
                ]}
                fmt={(v) => `$${Math.round(v).toLocaleString("en-US")}`}
                series={[
                  {
                    label: "Equity",
                    values: [settings.startBalance, ...curve.map((c) => c.equity)],
                    color: "var(--color-primary)",
                    width: 2,
                  },
                ]}
                hlines={[{ value: settings.startBalance, label: "Start", tone: "muted" }]}
              />
              <Note>Account equity after each closed trade, from the starting balance.</Note>
            </Panel>
            <Panel title="Which strategy works best">
              {best ? (
                <div className="grid gap-4 text-[13px]">
                  <div>
                    <span className="text-muted-foreground text-xs">Best performer</span>
                    <b className="text-up block text-[15px] font-semibold">{best.name}</b>
                    <span className="text-muted-foreground text-xs">{line(best.s)}</span>
                  </div>
                  {worst && (worst.s.expectancy ?? 0) < (best.s.expectancy ?? 0) && (
                    <div>
                      <span className="text-muted-foreground text-xs">Needs improvement</span>
                      <b className="text-down block text-[15px] font-semibold">{worst.name}</b>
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
                  A strategy needs at least {MIN_RANKED} closed trades in the range to be ranked.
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
                  {[...by]
                    .sort(
                      (a, b) =>
                        (b.s.trades >= MIN_RANKED ? 1 : 0) - (a.s.trades >= MIN_RANKED ? 1 : 0) ||
                        (b.s.expectancy ?? 0) - (a.s.expectancy ?? 0),
                    )
                    .map((x) => (
                      <tr key={x.name}>
                        <td className={cn(td, "font-sans")}>{x.name}</td>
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
                          {x.s.trades < MIN_RANKED ? (
                            <Chip>Too few</Chip>
                          ) : x === best ? (
                            <Chip tone="up">Best</Chip>
                          ) : (x.s.expectancy ?? 0) > 0 ? (
                            <Chip tone="blue">Profitable</Chip>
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
            </Note>
          </Panel>
        </>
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
