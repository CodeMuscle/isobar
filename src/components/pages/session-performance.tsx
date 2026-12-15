"use client";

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
import { sessionsAt, SESSION_LABEL, stats, type Stats } from "@/lib/account";
import type { ClosedTrade } from "@/lib/desk";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePerfFilter } from "./perf-filter";
import { money, pf, rr } from "./strategy-analytics";

const KEYS = ["asian", "london", "newyork", "overlap", "between"] as const;
type Key = (typeof KEYS)[number];
const LONG: Record<Key, string> = {
  asian: "Asian",
  london: "London",
  newyork: "New York",
  overlap: "London–New York overlap",
  between: "Between sessions",
};
const istHour = (ms: number) => new Date(ms + 19_800_000).getUTCHours();
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

export function SessionPerformance() {
  const { trades, controls, settings, ready } = usePerfFilter();

  const bucket: Record<Key, ClosedTrade[]> = { asian: [], london: [], newyork: [], overlap: [], between: [] };
  for (const t of trades) {
    const s = sessionsAt(t.openedAt);
    if (!s.length) bucket.between.push(t);
    for (const k of s) bucket[k].push(t);
  }
  const rows = KEYS.map((k) => ({ k, s: stats(bucket[k], settings.startBalance) })).filter((r) => r.s.trades > 0);
  const ranked = [...rows].filter((r) => r.s.trades >= 3).sort((a, b) => (b.s.expectancy ?? 0) - (a.s.expectancy ?? 0));
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : null;

  const hours = Array.from({ length: 24 }, (_, h) => {
    const ts = trades.filter((t) => istHour(t.openedAt) === h);
    return { h, n: ts.length, pnl: ts.reduce((a, t) => a + t.pnl, 0), wins: ts.filter((t) => t.pnl > 0).length };
  });
  const enough = hours.filter((x) => x.n >= 2);
  const bestH = [...enough].sort((a, b) => b.pnl - a.pnl)[0];
  const worstH = [...enough].sort((a, b) => a.pnl - b.pnl)[0];
  const losingHours = hours
    .filter((x) => x.pnl < 0)
    .sort((a, b) => a.pnl - b.pnl)
    .slice(0, 3);
  const maxAbs = Math.max(1, ...hours.map((x) => Math.abs(x.pnl)));

  return (
    <Page>
      <PageHeader title="Performance by session" subtitle="Closed trades · paper account" />
      <PaperNotice />
      {controls}
      {!ready ? null : trades.length === 0 ? (
        <Panel>
          <Empty>No closed trades in this range yet.</Empty>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-3 @max-[1000px]:grid-cols-2 @max-[380px]:grid-cols-1">
            {(["asian", "london", "newyork", "overlap"] as const).map((k) => {
              const s = stats(bucket[k], settings.startBalance);
              return (
                <Stat
                  key={k}
                  label={`${SESSION_LABEL[k]}${k === "overlap" ? "" : " session"}`}
                  value={s.trades ? money(s.net) : "—"}
                  tone={s.trades ? (s.net >= 0 ? "up" : "down") : undefined}
                  sub={
                    s.trades
                      ? `${s.trades} trades · ${Math.round(s.winRate ?? 0)}% won · avg ${rr(s.avgRR)}`
                      : "No trades"
                  }
                />
              );
            })}
          </div>

          <Panel title="Session breakdown">
            <TableWrap>
              <table className="num w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    {["Session", "Trades", "Win rate", "Avg R:R", "Net", "Profit factor", "Expectancy", ""].map(
                      (h, i) => (
                        <th key={h} className={cn(th, i >= 1 && i <= 6 && "text-right")}>
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ k, s }) => (
                    <tr key={k}>
                      <td className={cn(td, "min-w-[150px] font-sans")}>{LONG[k]}</td>
                      <td className={cn(td, "text-right")}>{s.trades}</td>
                      <td className={cn(td, "text-right")}>{s.winRate !== null ? `${Math.round(s.winRate)}%` : "—"}</td>
                      <td className={cn(td, "text-right")}>{rr(s.avgRR)}</td>
                      <td className={cn(td, "text-right", s.net >= 0 ? "text-up" : "text-down")}>{money(s.net)}</td>
                      <td className={cn(td, "text-right")}>{pf(s.profitFactor)}</td>
                      <td className={cn(td, "text-right")}>{s.expectancy !== null ? money(s.expectancy) : "—"}</td>
                      <td className={td}>
                        {best?.k === k ? (
                          <Chip tone="up">Best</Chip>
                        ) : worst?.k === k ? (
                          <Chip tone="down">Weakest</Chip>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Note>
              A trade counts in the session it opened in, by Tokyo, London and New York local trading hours. Trades
              opened in the London–New York overlap count in London, New York and the overlap.
            </Note>
          </Panel>

          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
            <Panel title="Profit and loss by hour opened (IST)">
              <div className="relative h-[220px]">
                <div className="border-muted-foreground/50 absolute top-1/2 right-0 left-0 border-t" />
                <div className="absolute inset-0 flex gap-[2px]">
                  {hours.map((x) => {
                    const h = (Math.abs(x.pnl) / maxAbs) * 50;
                    return (
                      <div
                        key={x.h}
                        className="relative h-full flex-1"
                        title={`${hourLabel(x.h)} IST: ${money(x.pnl)} over ${x.n} trades`}
                      >
                        {x.n > 0 && (
                          <div
                            className={cn("absolute right-0 left-0 rounded-[1px]", x.pnl >= 0 ? "bg-up" : "bg-down")}
                            style={
                              x.pnl >= 0
                                ? { bottom: "50%", height: `${Math.max(h, 0.8)}%` }
                                : { top: "50%", height: `${h}%` }
                            }
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
                <span className="num text-muted-foreground absolute top-0 left-0 text-[10px]">
                  +${formatNumber(maxAbs, 0)}
                </span>
                <span className="num text-muted-foreground absolute bottom-0 left-0 text-[10px]">
                  −${formatNumber(maxAbs, 0)}
                </span>
              </div>
              <div className="text-muted-foreground mt-1 flex justify-between text-[10px]">
                {[0, 4, 8, 12, 16, 20].map((h) => (
                  <span key={h}>{hourLabel(h).replace(" ", "")}</span>
                ))}
              </div>
            </Panel>
            <Panel title="Best and worst hours">
              {bestH ? (
                <dl className="m-0 grid gap-3 text-[13px]">
                  <div>
                    <dt className="text-muted-foreground text-xs">Best trading hour</dt>
                    <dd className="m-0 font-medium">
                      {hourLabel(bestH.h)} to {hourLabel((bestH.h + 1) % 24)} IST
                    </dd>
                    <dd className="text-muted-foreground m-0 text-xs">
                      {money(bestH.pnl)} over {bestH.n} trades · {Math.round((bestH.wins / bestH.n) * 100)}% won
                    </dd>
                  </div>
                  {worstH && worstH !== bestH && (
                    <div>
                      <dt className="text-muted-foreground text-xs">Worst trading hour</dt>
                      <dd className="m-0 font-medium">
                        {hourLabel(worstH.h)} to {hourLabel((worstH.h + 1) % 24)} IST
                      </dd>
                      <dd className="text-muted-foreground m-0 text-xs">
                        {money(worstH.pnl)} over {worstH.n} trades · {Math.round((worstH.wins / worstH.n) * 100)}% won
                      </dd>
                    </div>
                  )}
                </dl>
              ) : (
                <p className="text-muted-foreground m-0 text-[13px]">
                  An hour needs at least two trades to be compared.
                </p>
              )}
              <ul className="m-0 mt-3 grid gap-1 pl-4 text-[13px]">
                {best && <li>{summary(LONG[best.k], best.s, "most")}</li>}
                {worst && <li>{summary(LONG[worst.k], worst.s, "least")}</li>}
                {losingHours.length > 0 && (
                  <li>Losing hours: {losingHours.map((x) => hourLabel(x.h)).join(", ")} IST.</li>
                )}
              </ul>
            </Panel>
          </div>
        </>
      )}
    </Page>
  );
}

function summary(name: string, s: Stats, which: "most" | "least") {
  const per = s.expectancy !== null ? money(s.expectancy) : "—";
  if (which === "most") return `${name} gives the most per trade: ${per} at a ${Math.round(s.winRate ?? 0)}% win rate.`;
  return `${name} gives the least: ${per} per trade.${s.net < 0 ? ` Skipping it would have saved $${formatNumber(-s.net, 2)}.` : ""}`;
}
