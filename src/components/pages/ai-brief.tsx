"use client";

import { useMemo, useState } from "react";
import { Chip, Page, PageHeader, Panel, TableWrap, td } from "@/components/shell/page";
import { LivePrice } from "@/components/shell/live-price";
import { useCalendar } from "@/hooks/use-calendar";
import { useHistory } from "@/hooks/use-history";
import { useNow } from "@/hooks/use-now";
import { buildBrief, TF_LABEL } from "@/lib/brief";
import { formatNumber } from "@/lib/format";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const f = (v: number) => formatNumber(v, 2);

export function AiBrief() {
  const m15 = useHistory("XAUUSD", "15m", false);
  const h1 = useHistory("XAUUSD", "1h", false);
  const h4 = useHistory("XAUUSD", "4h", false);
  const d1 = useHistory("XAUUSD", "1d", false);
  const cal = useCalendar();
  const now = useNow();
  // The brief is built on demand, like a report: it doesn't change under you while you read it.
  const [builtAt, setBuiltAt] = useState(0);
  const ready = h1.candles.length >= 60;
  const stamp = builtAt || (ready ? 1 : 0);
  const hasNow = now > 0;
  const built = useMemo(
    () =>
      stamp && now
        ? {
            at: now,
            brief: buildBrief(
              { "15m": m15.candles, "1h": h1.candles, "4h": h4.candles, "1d": d1.candles },
              cal.data?.events ?? [],
              now,
            ),
          }
        : null,
    [stamp, cal.data, hasNow], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const brief = built?.brief ?? null;
  const dirCls =
    brief?.direction === "Bullish" ? "text-up" : brief?.direction === "Bearish" ? "text-down" : "text-amber";

  return (
    <Page>
      <PageHeader
        title="AI market brief"
        subtitle="XAUUSD · Gold vs US dollar"
        chip={<Chip tone="blue">Live inputs</Chip>}
        aside={<LivePrice />}
      />
      <section className="bg-card flex flex-wrap items-center gap-3 rounded-xl border px-5 py-4 @max-[640px]:p-3.5">
        <Chip>Rule-based draft</Chip>
        <p className="text-muted-foreground m-0 min-w-0 flex-1 text-[13px]" role="status" aria-live="polite">
          {brief
            ? `Built at ${formatIstTime(built!.at)} IST from live 15m, 1H, 4H and 1D candles. Claude-written reports need an Anthropic API key, which is a paid service, so they are off.`
            : (h1.error ?? "Loading candles…")}
        </p>
        <button
          type="button"
          disabled={!ready}
          onClick={() => setBuiltAt(Date.now())}
          className="bg-primary text-primary-foreground min-h-10 rounded-[10px] px-4 text-sm font-medium disabled:opacity-50"
        >
          Generate updated XAUUSD report
        </button>
      </section>

      {brief && (
        <div className="grid grid-cols-2 gap-4 @max-[900px]:grid-cols-1">
          <Panel title="Current market direction">
            <div className={cn("text-2xl font-semibold", dirCls)}>{brief.direction}</div>
            <div className="mt-0.5 text-sm">{brief.headline}</div>
            <p className="text-muted-foreground mt-2.5 mb-3 text-[13px]">{brief.summary}</p>
            <div className="flex flex-wrap gap-1.5">
              {brief.byTf.map((x) => (
                <Chip key={x.tf} tone={x.label === "Bullish" ? "up" : x.label === "Bearish" ? "down" : "muted"}>
                  {TF_LABEL[x.tf]} · {x.label}
                </Chip>
              ))}
            </div>
          </Panel>
          <Panel
            title="AI confidence"
            right={
              <Chip tone={brief.confidenceLabel === "High" ? "up" : brief.confidenceLabel === "Low" ? "down" : "amber"}>
                {brief.confidenceLabel}
              </Chip>
            }
          >
            <div className="flex items-baseline gap-2">
              <b className="num text-3xl font-medium">{brief.confidence}%</b>
              <span className="text-muted-foreground text-xs">confidence</span>
            </div>
            <div className="bg-muted mt-2 h-1.5 rounded-full">
              <div className="bg-primary h-full rounded-full" style={{ width: `${brief.confidence}%` }} />
            </div>
            <h4 className="text-muted-foreground mt-3 mb-1.5 text-xs font-medium">Supporting evidence</h4>
            <ul className="m-0 grid gap-1 pl-4 text-[13px]">
              {brief.evidence.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Panel>
          {(["bull", "bear"] as const).map((k) => {
            const s = brief[k];
            return (
              <Panel
                key={k}
                title={k === "bull" ? "Bullish scenario" : "Bearish scenario"}
                right={<Chip tone={k === "bull" ? "up" : "down"}>{s.prob}% likely</Chip>}
              >
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                  <dt className="text-muted-foreground">Trigger</dt>
                  <dd className="m-0">{s.trigger}</dd>
                  <dt className="text-muted-foreground">Targets</dt>
                  <dd className="num m-0">{s.targets}</dd>
                  <dt className="text-muted-foreground">Invalidation</dt>
                  <dd className="m-0">{s.invalidation}</dd>
                </dl>
                <p className="text-muted-foreground m-0 mt-2.5 text-xs">{s.note}</p>
              </Panel>
            );
          })}
          <Panel title="Important price levels">
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <tbody>
                  {brief.levels.map((l) => (
                    <tr key={`${l.kind}${l.price}`} className={l.kind === "Price now" ? "bg-primary/10" : ""}>
                      <td className={td}>
                        <Chip
                          tone={
                            l.kind === "Resistance"
                              ? "down"
                              : l.kind === "Support"
                                ? "up"
                                : l.kind === "Price now"
                                  ? "blue"
                                  : "muted"
                          }
                        >
                          {l.kind}
                        </Chip>
                      </td>
                      <td className={cn(td, "num text-right")}>{f(l.price)}</td>
                      <td className={cn(td, "text-muted-foreground text-xs")}>{l.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Panel>
          <Panel title="Technical indicator summary" right={<Chip>1H</Chip>}>
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <tbody>
                  {brief.indicators.map((r) => (
                    <tr key={r.name}>
                      <td className={cn(td, "whitespace-nowrap")}>{r.name}</td>
                      <td className={cn(td, "num text-right whitespace-nowrap")}>{r.value}</td>
                      <td className={cn(td, "text-muted-foreground min-w-[180px] text-xs")}>{r.read}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Panel>
          <Panel title="Potential trading opportunities">
            <div className="grid gap-3">
              {brief.ideas.map((i) => (
                <div key={i.side} className="bg-background/40 rounded-[10px] border p-3">
                  <div className="flex items-center gap-2">
                    <Chip tone={i.side === "Buy" ? "up" : "down"}>{i.side}</Chip>
                    <b className="text-sm font-medium">{i.title}</b>
                  </div>
                  <dl className="num m-0 mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs @min-[500px]:grid-cols-4">
                    <div>
                      <dt className="text-muted-foreground">Entry</dt>
                      <dd className="m-0">{i.entry}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Stop</dt>
                      <dd className="text-down m-0">{f(i.stop)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Targets</dt>
                      <dd className="text-up m-0">{i.targets.map(f).join(", ")}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Reward to risk</dt>
                      <dd className="m-0">{i.rr.toFixed(1)} to 1</dd>
                    </div>
                  </dl>
                  <p className="text-muted-foreground m-0 mt-2 text-xs">{i.why}</p>
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="Upcoming economic events">
            {brief.events.length === 0 ? (
              <p className="text-muted-foreground m-0 text-[13px]">
                {cal.data ? "No high- or medium-impact US releases in the next five days." : "Calendar loading…"}
              </p>
            ) : (
              <ul className="m-0 grid list-none gap-2.5 p-0 text-[13px]">
                {brief.events.map((e) => (
                  <li key={e.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="font-medium">
                        {e.currency} {e.title}
                      </b>
                      <Chip tone={e.impact === "high" ? "down" : "amber"}>
                        {e.impact === "high" ? "High" : "Medium"}
                      </Chip>
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {formatIstDay(e.time)}, {formatIstTime(e.time)} IST ·{" "}
                      {e.impact === "high"
                        ? "High-impact US data. Gold often moves one to three ATRs around the release."
                        : "Can move the dollar, and gold with it, for a short time."}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Reasons to avoid trading" className="@min-[900px]:col-span-2">
            <ul className="m-0 grid gap-1 pl-4 text-[13px]">
              {brief.avoid.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </Panel>
        </div>
      )}
      <p className="text-muted-foreground m-0 text-center text-xs">
        Not financial advice. This brief is a rule-based reading of live prices and the calendar; check quotes and news
        before you trade.
      </p>
    </Page>
  );
}
