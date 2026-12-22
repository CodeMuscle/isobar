"use client";

import { useMemo } from "react";
import { Chip, Empty, Loading, Note, Page, PageHeader, Panel, PaperNotice } from "@/components/shell/page";
import { useNow } from "@/hooks/use-now";
import { edges, type Edge } from "@/lib/insights";
import { formatIstDay } from "@/lib/time";
import { cn } from "@/lib/utils";
import { money, pct, plain, SampleNote, SignedBar, tone, useTradeSet } from "./common";

type Call = { label: string; tone: "up" | "down" | "amber" | "muted"; why: string };

/** A plain reading of a strategy's numbers. Shown with its reason; it changes nothing by itself. */
function call(e: Edge): Call {
  if (e.trades < 10) return { label: "Too early", tone: "muted", why: `${e.trades} trades; needs 10 before any call.` };
  if (e.pnl > 0 && e.withoutBest <= 0)
    return { label: "One-trade edge", tone: "amber", why: "In profit only because of its single best trade." };
  if (e.recent && e.recent.last < 0 && e.recent.before > 0)
    return {
      label: "Fading",
      tone: "amber",
      why: `The last 10 trades average ${money(e.recent.last)}, after ${money(e.recent.before)} before.`,
    };
  if (e.pnl > 0 && (e.profitFactor ?? 9) >= 1.3)
    return {
      label: "Real edge",
      tone: "up",
      why: `Makes ${e.profitFactor === null ? "only gains" : `$${e.profitFactor.toFixed(2)} per $1 lost`}, and holds without its best trade.`,
    };
  if (e.pnl < 0 && e.trades >= 20) return { label: "No edge", tone: "down", why: `Losing over ${e.trades} trades.` };
  return { label: "Unclear", tone: "muted", why: "Not clearly winning or losing yet." };
}

export function StrategyEdge() {
  const now = useNow();
  const { trades, ready, controls } = useTradeSet(now);
  const list = useMemo(() => edges(trades), [trades]);

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="Strategy edge" subtitle="Which strategies really earn, and which ride on luck" />
        <Loading label="Reading the journal…" rows={4} />
      </Page>
    );

  const max = Math.max(1, ...list.map((e) => Math.abs(e.pnl)));

  return (
    <Page>
      <PageHeader
        title="Strategy edge"
        subtitle="Which strategies really earn, and which ride on luck"
        aside={controls}
      />
      <PaperNotice>
        A plain reading of each strategy&apos;s closed paper trades. The call beside each one is shown with its reason;
        it doesn&apos;t switch anything off. The runner&apos;s keep/remove verdicts stay on the Strategy report.
      </PaperNotice>
      <SampleNote n={trades.length} />

      {list.length === 0 ? (
        <Panel title="Strategies">
          <Empty>No closed trades in this range yet.</Empty>
        </Panel>
      ) : (
        <>
          <Panel title="Net by strategy">
            <ul className="m-0 grid list-none gap-2.5 p-0 text-[13px]">
              {list.map((e) => (
                <li
                  key={e.strategy}
                  className="grid grid-cols-[minmax(0,220px)_minmax(0,1fr)_100px] items-center gap-3 @max-[560px]:grid-cols-[minmax(0,1fr)_90px]"
                >
                  <span className="truncate font-medium">{e.strategy}</span>
                  <SignedBar value={e.pnl} max={max} className="@max-[560px]:col-span-2 @max-[560px]:row-start-2" />
                  <span className={cn("num text-right", tone(e.pnl))}>{money(e.pnl)}</span>
                </li>
              ))}
            </ul>
          </Panel>

          <div className="grid grid-cols-2 gap-4 @max-[900px]:grid-cols-1" data-testid="edge-cards">
            {list.map((e) => {
              const c = call(e);
              return (
                <section key={e.strategy} className="bg-card min-w-0 rounded-2xl border p-4">
                  <div className="flex items-start gap-2">
                    <h3 className="m-0 min-w-0 flex-1 truncate text-[15px] font-semibold">{e.strategy}</h3>
                    <Chip tone={c.tone}>{c.label}</Chip>
                  </div>
                  <p className="text-muted-foreground m-0 mt-1 text-[13px]">{c.why}</p>
                  <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2.5 text-[13px] @max-[420px]:grid-cols-2">
                    <Fact k="Net" v={<span className={tone(e.pnl)}>{money(e.pnl)}</span>} />
                    <Fact k="Trades" v={e.trades} />
                    <Fact k="Won" v={pct(e.wins, e.trades)} />
                    <Fact k="Per trade" v={<span className={tone(e.perTrade)}>{money(e.perTrade, 1)}</span>} />
                    <Fact k="$ won per $ lost" v={e.profitFactor === null ? "—" : e.profitFactor.toFixed(2)} />
                    <Fact k="Worst fall" v={plain(e.worstFall)} />
                    <Fact
                      k="Without its best trade"
                      v={<span className={tone(e.withoutBest)}>{money(e.withoutBest)}</span>}
                    />
                    <Fact
                      k="Best trade"
                      v={e.best ? <span className="text-up">{money(e.best.pnl)}</span> : "—"}
                      sub={e.best ? formatIstDay(e.best.closedAt) : undefined}
                    />
                    <Fact
                      k="Last 10 vs before"
                      v={
                        e.recent ? (
                          <span className={tone(e.recent.last - e.recent.before)}>{money(e.recent.last, 1)}</span>
                        ) : (
                          "—"
                        )
                      }
                      sub={e.recent ? `was ${money(e.recent.before, 1)}` : "needs 20 trades"}
                    />
                  </dl>
                </section>
              );
            })}
          </div>
          <Note>
            Real edge: in profit, $1.30 or more won per $1 lost, and still in profit without its best trade. One-trade
            edge: the profit is all one trade. Fading: the last 10 trades lose on average after a winning start. No
            edge: losing after 20 or more trades.
          </Note>
        </>
      )}
    </Page>
  );
}

function Fact({ k, v, sub }: { k: string; v: React.ReactNode; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{k}</dt>
      <dd className="num m-0 truncate font-medium">{v}</dd>
      {sub && <dd className="text-muted-foreground m-0 truncate text-[11px]">{sub}</dd>}
    </div>
  );
}
