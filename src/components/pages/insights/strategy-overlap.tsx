"use client";

import { useMemo, useState } from "react";
import { Chip, Empty, Loading, Note, Page, PageHeader, Panel, PaperNotice, Seg } from "@/components/shell/page";
import { useNow } from "@/hooks/use-now";
import { allRedDays, correlation, dailyByStrategy, teams } from "@/lib/insights";
import { cn } from "@/lib/utils";
import { money, plain, SampleNote, Tile, tone, useTradeSet } from "./common";

type Sort = "net" | "fall" | "ratio";

export function StrategyOverlap() {
  const now = useNow();
  const { trades, ready, controls } = useTradeSet(now);
  const [sort, setSort] = useState<Sort>("ratio");
  const daily = useMemo(() => dailyByStrategy(trades), [trades]);
  const all = useMemo(() => teams(trades), [trades]);
  const red = allRedDays(trades);

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="Strategy overlap" subtitle="Do your strategies win and lose on the same days?" />
        <Loading label="Reading the journal…" rows={4} />
      </Page>
    );

  const { names, rows } = daily;
  const pairs: { a: string; b: string; r: number | null; both: number }[] = [];
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++) {
      // Only days both traded: a day off isn't a $0 result.
      const idx = rows[i].traded.map((t, d) => (t && rows[j].traded[d] ? d : -1)).filter((d) => d >= 0);
      pairs.push({
        a: names[i],
        b: names[j],
        r: correlation(
          idx.map((d) => rows[i].values[d]),
          idx.map((d) => rows[j].values[d]),
        ),
        both: idx.length,
      });
    }
  const rOf = (a: string, b: string) => pairs.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
  const known = pairs.filter((p) => p.r !== null);
  const avgR = known.length ? known.reduce((s, p) => s + p.r!, 0) / known.length : null;
  const ranked = [...all].sort((x, y) =>
    sort === "net"
      ? y.net - x.net
      : sort === "fall"
        ? x.worstFall - y.worstFall
        : y.net / Math.max(1, y.worstFall) - x.net / Math.max(1, x.worstFall),
  );
  const everyone = all.find((t) => t.members.length === names.length);
  const best = ranked[0];

  return (
    <Page>
      <PageHeader
        title="Strategy overlap"
        subtitle="Do your strategies win and lose on the same days?"
        aside={controls}
      />
      <PaperNotice>
        Strategies that lose on the same days add risk instead of spreading it. This page compares each strategy&apos;s
        daily P&amp;L, and tries every combination of them on your real trades. Days a strategy didn&apos;t trade are
        left out of its pairings.
      </PaperNotice>
      <SampleNote n={trades.length} />

      {names.length < 2 ? (
        <Panel title="Overlap">
          <Empty>Needs closed trades from two or more strategies.</Empty>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-3 @max-[900px]:grid-cols-2">
            <Tile label="Strategies" value={names.length} sub={`${daily.days.length} trading days`} />
            <Tile
              label="Average daily correlation"
              value={avgR === null ? "—" : avgR.toFixed(2)}
              sub={
                avgR === null
                  ? "too few shared days"
                  : avgR > 0.5
                    ? "they move together"
                    : avgR < 0.2
                      ? "well spread"
                      : "some overlap"
              }
            />
            <Tile label="All-red days" value={`${red.red} of ${red.multi}`} sub="days 2+ traded and all lost" />
            <Tile
              label="Best combination"
              value={best ? <span className={tone(best.net)}>{money(best.net)}</span> : "—"}
              sub={best ? `${best.members.length} of ${names.length} strategies` : ""}
            />
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 @max-[1000px]:grid-cols-1">
            <Panel title="Daily P&L correlation">
              <div className="overflow-x-auto">
                <table className="border-separate border-spacing-1 text-[12px]" data-testid="overlap-grid">
                  <thead>
                    <tr>
                      <th />
                      {names.map((n, i) => (
                        <th key={n} className="text-muted-foreground px-1 font-normal" title={n}>
                          {i + 1}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {names.map((a, i) => (
                      <tr key={a}>
                        <th className="max-w-[180px] truncate pr-2 text-left font-medium" title={a}>
                          {i + 1}. {a}
                        </th>
                        {names.map((b) => {
                          if (a === b)
                            return (
                              <td key={b} className="bg-muted size-12 rounded text-center">
                                —
                              </td>
                            );
                          const p = rOf(a, b)!;
                          const r = p.r;
                          return (
                            <td
                              key={b}
                              title={`${a} vs ${b}: ${r === null ? "too few shared days" : r.toFixed(2)} over ${p.both} shared days`}
                              className="num size-12 rounded text-center"
                              style={
                                r === null
                                  ? { background: "var(--color-muted)" }
                                  : {
                                      background: `color-mix(in oklab, var(--color-${r > 0 ? "down" : "up"}) ${Math.round(10 + Math.abs(r) * 60)}%, transparent)`,
                                    }
                              }
                            >
                              {r === null ? "·" : r.toFixed(1)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Note>
                +1: they win and lose on the same days (red, no spreading). 0: unrelated. −1: one wins when the other
                loses (green, good spreading). Needs 3 or more shared days.
              </Note>
            </Panel>

            <Panel title="Each strategy alone">
              <ul className="m-0 grid list-none gap-2 p-0 text-[13px]">
                {rows.map((r) => {
                  const net = r.values.reduce((a, b) => a + b, 0);
                  const traded = r.traded.filter(Boolean).length;
                  const green = r.values.filter((v, i) => r.traded[i] && v > 0).length;
                  return (
                    <li
                      key={r.name}
                      className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-3 border-b pb-2"
                    >
                      <span className="truncate font-medium">{r.name}</span>
                      <span className="text-muted-foreground text-xs">
                        {green}/{traded} green days
                      </span>
                      <span className={cn("num w-24 text-right", tone(net))}>{money(net)}</span>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          </div>

          <Panel
            title="Every combination, on your real days"
            right={
              <Seg
                label="Sort by"
                value={sort}
                onChange={setSort}
                options={[
                  { id: "ratio", label: "Net ÷ worst fall" },
                  { id: "net", label: "Net" },
                  { id: "fall", label: "Smallest fall" },
                ]}
              />
            }
          >
            {all.length === 0 ? (
              <Empty>More than 8 strategies: too many combinations to try.</Empty>
            ) : (
              <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px]">
                {ranked.slice(0, 12).map((t, i) => (
                  <li
                    key={t.members.join("|")}
                    className="grid grid-cols-[28px_minmax(0,1fr)_auto_auto] items-center gap-3 border-b py-2 @max-[560px]:grid-cols-[28px_minmax(0,1fr)]"
                  >
                    <span className="text-muted-foreground num">{i + 1}</span>
                    <span className="flex min-w-0 flex-wrap gap-1">
                      {t.members.map((m) => (
                        <Chip key={m} tone="muted" className="max-w-[200px]">
                          {m}
                        </Chip>
                      ))}
                      {t === everyone && <Chip tone="blue">All of them</Chip>}
                    </span>
                    <span
                      className={cn("num w-24 text-right @max-[560px]:col-start-2 @max-[560px]:text-left", tone(t.net))}
                    >
                      {money(t.net)}
                    </span>
                    <span className="text-muted-foreground num w-32 text-right text-xs @max-[560px]:col-start-2 @max-[560px]:text-left">
                      worst fall {plain(t.worstFall)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Note>
              Each combination adds up the chosen strategies&apos; real daily P&amp;L, as if only they had run. Worst
              fall is the largest drop from a running high. It looks back, so the best past combination isn&apos;t a
              promise.
            </Note>
          </Panel>
        </>
      )}
    </Page>
  );
}
