"use client";

import Link from "next/link";
import { useState } from "react";
import { Empty, Loading, Note, Page, PageHeader, Panel, PaperNotice, Seg, Stat } from "@/components/shell/page";
import { alertsStore, execStore, guardStore, settingsStore } from "@/hooks/use-account";
import { openTradeDetail } from "@/hooks/use-chats";
import { useDesk } from "@/hooks/use-desk";
import { useNow } from "@/hooks/use-now";
import { discipline, type Indicator } from "@/lib/discipline";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

type Range = "7" | "30" | "all";
const RANGES: { id: Range; label: string }[] = [
  { id: "7", label: "7 days" },
  { id: "30", label: "30 days" },
  { id: "all", label: "All" },
];
const SHOWN = 20;

export function Discipline() {
  const { desk, ready } = useDesk();
  const [exec] = execStore.use();
  const [alerts] = alertsStore.use();
  const [guard] = guardStore.use();
  const [settings] = settingsStore.use();
  const [range, setRange] = useState<Range>("30");
  const now = useNow();

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="Discipline" subtitle="How closely trading follows your rules" />
        <Loading label="Reading the journal…" rows={4} />
      </Page>
    );

  const from = range === "all" ? 0 : now - Number(range) * 864e5;
  const refusals = [
    ...exec.orders
      .filter((o) => o.status === "rejected")
      .map((o) => ({ time: o.time, text: `${o.side > 0 ? "Buy" : "Sell"} ${o.symbol} refused: ${o.note}` })),
    ...alerts.items.filter((a) => a.type === "skip").map((a) => ({ time: a.time, text: a.message })),
  ];
  const out = discipline({
    open: desk.open,
    closed: desk.closed,
    mods: exec.mods,
    refusals,
    guard,
    startBalance: settings.startBalance,
    maxTrades: settings.maxTrades,
    from,
    to: now,
  });
  const entries = [...desk.open, ...desk.closed].filter((t) => t.openedAt >= from).length;
  // Refusals are the checks doing their job, so they aren't counted as deviations.
  const deviations = out.filter((i) => i.id !== "refused" && !i.off).reduce((a, i) => a + i.count, 0);
  const clean = out.filter((i) => i.id !== "refused" && !i.off && i.count === 0).length;
  const measured = out.filter((i) => i.id !== "refused" && !i.off).length;

  return (
    <Page>
      <PageHeader
        title="Discipline"
        subtitle="How closely trading follows your rules"
        aside={<Seg label="Period" value={range} onChange={setRange} options={RANGES} />}
      />
      <PaperNotice>
        Counts of measurable differences between what was done and the rules you set. They show what happened, not why.
        Rules are set on the{" "}
        <Link href="/risk-guard" className="underline underline-offset-2">
          Risk guard
        </Link>{" "}
        page.
      </PaperNotice>

      <div className="grid grid-cols-4 gap-6 @max-[900px]:grid-cols-2 @max-[560px]:gap-3">
        <Stat label="Entries" value={entries} sub={range === "all" ? "All time" : `Last ${range} days`} />
        <Stat
          label="Deviations"
          value={deviations}
          tone={deviations ? "amber" : "up"}
          sub="Across the measures below"
        />
        <Stat label="Clean measures" value={`${clean} of ${measured}`} sub="With nothing counted" />
        <Stat
          label="Refused or skipped"
          value={out.find((i) => i.id === "refused")!.count}
          tone="blue"
          sub="Orders the checks stopped"
        />
      </div>

      <div className="grid grid-cols-2 gap-6 @max-[900px]:grid-cols-1">
        {out.map((i) => (
          <IndicatorPanel key={i.id} i={i} />
        ))}
      </div>
      <Note>
        Entries imported from MT5 or a file aren&apos;t checked against rules or sessions. Rule checks use the rules as
        they are set now, and each trade&apos;s planned stop and target at entry. Stop changes come from the Positions
        page&apos;s modification log.
      </Note>
    </Page>
  );
}

function IndicatorPanel({ i }: { i: Indicator }) {
  const isRefusal = i.id === "refused";
  return (
    <Panel
      title={i.label}
      right={
        <span
          data-testid={`discipline-${i.id}`}
          className={cn(
            "num rounded-md px-2 py-0.5 text-sm font-semibold",
            i.off
              ? "text-muted-foreground"
              : i.count === 0
                ? "text-up"
                : isRefusal
                  ? "text-primary"
                  : "bg-amber/12 text-amber",
          )}
        >
          {i.off ? "Off" : i.count}
        </span>
      }
    >
      <p className="text-muted-foreground m-0 text-[13px]">{i.measure}</p>
      {i.off ? (
        <p className="m-0 mt-2 text-[13px]">{i.off}</p>
      ) : i.items.length === 0 ? (
        <Empty>Nothing in this period.</Empty>
      ) : (
        <ul className="m-0 mt-2 grid list-none gap-0 p-0">
          {i.items.slice(0, SHOWN).map((x, n) => (
            <li
              key={`${x.time}-${n}`}
              className="flex items-start justify-between gap-3 border-b py-2 text-[13px] last:border-b-0"
            >
              <span className="min-w-0">
                <span className="text-muted-foreground num block text-xs">
                  {formatIstDay(x.time)}
                  {i.id === "overCap" ? "" : `, ${formatIstTime(x.time)}`}
                </span>
                <span className="break-words">{x.text}</span>
              </span>
              {x.tradeId && (
                <button
                  type="button"
                  onClick={() => openTradeDetail(x.tradeId!)}
                  className="text-primary min-h-9 shrink-0 rounded-md px-2 text-[13px] font-medium hover:underline pointer-coarse:min-h-10"
                >
                  Details
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {i.items.length > SHOWN && (
        <p className="text-muted-foreground m-0 mt-1 text-xs">
          Showing the latest {SHOWN} of {i.items.length}.
        </p>
      )}
    </Panel>
  );
}
