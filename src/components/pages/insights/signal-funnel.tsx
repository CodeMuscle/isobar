"use client";

import { useState } from "react";
import { Chip, Empty, Loading, Note, Page, PageHeader, Panel, PaperNotice, Seg } from "@/components/shell/page";
import { useDesk } from "@/hooks/use-desk";
import { signalStore, type SignalEvent, type SignalOutcome } from "@/hooks/use-insights";
import { useNow } from "@/hooks/use-now";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { money, pct, Tile, tone } from "./common";

type Period = "7" | "30" | "all";
const PERIODS: { id: Period; label: string }[] = [
  { id: "7", label: "7 days" },
  { id: "30", label: "30 days" },
  { id: "all", label: "All" },
];
const OUTCOME: Record<SignalOutcome, { label: string; cls: string }> = {
  opened: { label: "Opened", cls: "bg-primary" },
  skipped: { label: "Skipped", cls: "bg-amber" },
  blocked: { label: "Blocked by the risk guard", cls: "bg-down/70" },
  refused: { label: "Refused at the order", cls: "bg-down" },
  missed: { label: "Missed: no tab open", cls: "bg-muted-foreground/60" },
};

export function SignalFunnel() {
  const now = useNow();
  const { desk, ready } = useDesk();
  const [log] = signalStore.use();
  const [period, setPeriod] = useState<Period>("30");
  const [pick, setPick] = useState("all");

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="Signal funnel" subtitle="What became of every setup the runner found" />
        <Loading label="Reading the signal log…" rows={4} />
      </Page>
    );

  const from = period === "all" ? 0 : now - Number(period) * 864e5;
  const strategies = [...new Set(log.items.map((s) => s.strategy))].sort();
  const items = log.items.filter((s) => s.time >= from && (pick === "all" || s.strategy === pick));
  const closedById = new Map(desk.closed.map((c) => [c.id, c]));
  const openIds = new Set(desk.open.map((p) => p.id));
  const opened = items.filter((s) => s.outcome === "opened");
  const closed = opened.filter((s) => s.position && closedById.has(s.position));
  const still = opened.filter((s) => s.position && openIds.has(s.position));
  const green = closed.filter((s) => (closedById.get(s.position!)?.pnl ?? 0) > 0);
  const booked = closed.reduce((a, s) => a + (closedById.get(s.position!)?.pnl ?? 0), 0);
  const count = (o: SignalOutcome) => items.filter((s) => s.outcome === o).length;
  const reached = items.length - count("missed");

  const stages = [
    { label: "Setups found", n: items.length, leak: [] as [string, number][] },
    { label: "Seen while a tab was open", n: reached, leak: [["missed", count("missed")]] as [string, number][] },
    {
      label: "Sent as an order",
      n: opened.length + count("refused"),
      leak: [
        ["skipped", count("skipped")],
        ["blocked", count("blocked")],
      ] as [string, number][],
    },
    { label: "Opened", n: opened.length, leak: [["refused", count("refused")]] as [string, number][] },
    { label: "Closed", n: closed.length, leak: [["still open", still.length]] as [string, number][] },
    {
      label: "Closed green",
      n: green.length,
      leak: [["closed red", closed.length - green.length]] as [string, number][],
    },
  ];
  const max = Math.max(1, items.length);
  const reasons = [
    ...items
      .filter((s) => s.outcome !== "opened")
      .reduce((m, s) => m.set(s.note, (m.get(s.note) ?? 0) + 1), new Map<string, number>()),
  ].sort((a, b) => b[1] - a[1]);

  return (
    <Page>
      <PageHeader
        title="Signal funnel"
        subtitle="What became of every setup the runner found"
        aside={
          <>
            <label className="sr-only" htmlFor="funnel-strategy">
              Strategy
            </label>
            <select
              id="funnel-strategy"
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="bg-background h-10 max-w-[220px] min-w-0 rounded-lg border px-2.5 text-[13px]"
            >
              <option value="all">All strategies</option>
              {strategies.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <Seg label="Period" value={period} onChange={setPeriod} options={PERIODS} />
          </>
        }
      />
      <PaperNotice>
        Every setup the strategy runner finds is logged here with what happened to it. The log started with this version
        of Isobar, so setups from before it aren&apos;t counted. It is kept in this browser.
      </PaperNotice>

      {items.length === 0 ? (
        <Panel title="The funnel">
          <Empty>No setups logged in this range yet. They appear as the runner finds them.</Empty>
        </Panel>
      ) : (
        <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 @max-[1000px]:grid-cols-1">
          <Panel title="From setup to result">
            <ol className="m-0 grid list-none gap-3 p-0" data-testid="funnel">
              {stages.map((s, i) => (
                <li key={s.label} className="grid gap-1.5">
                  <div className="flex items-baseline gap-3 text-[13px]">
                    <span className="min-w-0 flex-1 font-medium">{s.label}</span>
                    <span className="num font-semibold">{s.n}</span>
                    <span className="text-muted-foreground num w-10 text-right">{pct(s.n, items.length)}</span>
                  </div>
                  <div className="bg-muted h-3 rounded-full">
                    <div
                      className={cn("h-3 rounded-full", i === stages.length - 1 ? "bg-up" : "bg-primary")}
                      style={{ width: `${(s.n / max) * 100}%` }}
                    />
                  </div>
                  {s.leak.some(([, n]) => n > 0) && (
                    <div className="flex flex-wrap gap-1.5">
                      {s.leak
                        .filter(([, n]) => n > 0)
                        .map(([l, n]) => (
                          <Chip key={l} tone="muted" className="max-w-none">
                            −{n} {l}
                          </Chip>
                        ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </Panel>
          <div className="grid content-start gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Tile
                label="Setup → trade"
                value={pct(opened.length, items.length)}
                sub={`${opened.length} of ${items.length}`}
              />
              <Tile
                label="Setup → green"
                value={<span className="text-up">{pct(green.length, items.length)}</span>}
                sub={`${green.length} closed green`}
              />
              <Tile label="Biggest leak" value={reasons[0] ? reasons[0][1] : 0} sub={reasons[0]?.[0] ?? "None"} />
              <Tile
                label="Booked from these"
                value={<span className={tone(booked)}>{money(booked)}</span>}
                sub={`${closed.length} closed`}
              />
            </div>
            <Panel title="Why setups didn't become trades">
              {reasons.length === 0 ? (
                <Empty>Every setup was traded.</Empty>
              ) : (
                <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px]">
                  {reasons.slice(0, 8).map(([r, n]) => (
                    <li key={r} className="flex gap-3">
                      <span className="min-w-0 flex-1">{r}</span>
                      <span className="num">{n}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}

      {strategies.length > 0 && (
        <Panel title="Each strategy's setups, by what became of them">
          <div className="grid gap-3">
            {strategies.map((st) => {
              const its = log.items.filter((s) => s.time >= from && s.strategy === st);
              return (
                <div
                  key={st}
                  className="grid grid-cols-[minmax(0,200px)_minmax(0,1fr)_auto] items-center gap-3 text-[13px] @max-[560px]:grid-cols-1"
                >
                  <span className="truncate font-medium">{st}</span>
                  <div className="bg-muted flex h-3 overflow-hidden rounded-full" aria-hidden="true">
                    {(Object.keys(OUTCOME) as SignalOutcome[]).map((o) => {
                      const n = its.filter((s) => s.outcome === o).length;
                      return n ? (
                        <div key={o} className={OUTCOME[o].cls} style={{ width: `${(n / its.length) * 100}%` }} />
                      ) : null;
                    })}
                  </div>
                  <span className="num text-muted-foreground">{its.length} setups</span>
                </div>
              );
            })}
          </div>
          <div className="text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {(Object.keys(OUTCOME) as SignalOutcome[]).map((o) => (
              <span key={o} className="flex items-center gap-1.5">
                <span className={cn("size-2.5 rounded-sm", OUTCOME[o].cls)} />
                {OUTCOME[o].label}
              </span>
            ))}
          </div>
        </Panel>
      )}

      <Panel title="Latest setups">
        {items.length === 0 ? (
          <Empty>None yet.</Empty>
        ) : (
          <ul className="m-0 grid list-none p-0 text-[13px]">
            {items.slice(0, 25).map((s: SignalEvent) => (
              <li key={s.id} className="flex flex-wrap items-baseline gap-x-3 border-b py-2">
                <span className="text-muted-foreground w-[150px]">
                  {formatIstDay(s.time)} · {formatIstTime(s.time)}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {s.side === "buy" ? "Buy" : "Sell"} · {s.strategy}
                </span>
                <Chip
                  tone={
                    s.outcome === "opened"
                      ? "up"
                      : s.outcome === "missed"
                        ? "muted"
                        : s.outcome === "skipped"
                          ? "amber"
                          : "down"
                  }
                >
                  {OUTCOME[s.outcome].label.split(":")[0]}
                </Chip>
                <span className="text-muted-foreground w-full pl-[162px] text-xs @max-[560px]:pl-0">{s.note}</span>
              </li>
            ))}
          </ul>
        )}
        <Note>
          Skipped: the strategy&apos;s daily rule, a schedule or the runner settings left it out. Blocked: the risk
          guard&apos;s lock, pause or stop. Refused: the order was checked and turned down (trade rules, a stale price,
          levels).
        </Note>
      </Panel>
    </Page>
  );
}
