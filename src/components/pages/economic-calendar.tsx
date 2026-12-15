"use client";

import { useState } from "react";
import {
  Chip,
  Empty,
  ErrorNote,
  Loading,
  Page,
  PageHeader,
  Panel,
  Seg,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { StatusChip } from "@/components/dashboard/status-chip";
import { useCalendar } from "@/hooks/use-calendar";
import { useNow } from "@/hooks/use-now";
import { formatIstDay, formatIstTime, istDayStart, splitDuration } from "@/lib/time";
import type { CalendarEvent } from "@/lib/types";
import { cn } from "@/lib/utils";

export type Cat = "inf" | "job" | "fed" | "gro" | "other";
export const CAT_LABEL: Record<Cat, string> = {
  inf: "Inflation",
  job: "Jobs",
  fed: "Fed",
  gro: "Growth",
  other: "Other",
};
export function categoryOf(title: string): Cat {
  if (/CPI|PCE|PPI|inflation|price index/i.test(title)) return "inf";
  if (/FOMC|Fed |Federal Funds|Powell|Fed Chair|monetary policy/i.test(title)) return "fed";
  if (/payroll|employment|unemployment|jobless|claims|earnings|ADP|JOLTS|job/i.test(title)) return "job";
  if (/GDP|retail|ISM|PMI|durable|industrial|housing|sentiment|confidence/i.test(title)) return "gro";
  return "other";
}

export const countdown = (ms: number) => {
  const d = splitDuration(ms);
  return d.days
    ? `${d.days}d ${d.hours}h ${d.minutes}m`
    : d.hours
      ? `${d.hours}h ${d.minutes}m`
      : `${d.minutes}m ${d.seconds}s`;
};

const IMPACT_TONE = { high: "down", medium: "amber", low: "muted", holiday: "muted" } as const;
const IMPACT_LABEL = { high: "High", medium: "Medium", low: "Low", holiday: "Holiday" } as const;

export function EconomicCalendar() {
  const cal = useCalendar();
  const now = useNow();
  const [when, setWhen] = useState<"up" | "done" | "all">("up");
  const [imp, setImp] = useState<"any" | "high" | "medium" | "low">("any");
  const [cat, setCat] = useState<"all" | Cat>("all");
  const [ccy, setCcy] = useState<"usd" | "all">("usd");
  const events = cal.data?.events ?? [];
  const usd = events.filter((e) => e.currency === "USD");
  const t = now || 0;

  const nextHigh = usd.filter((e) => e.impact === "high" && e.time > t).sort((a, b) => a.time - b.time);
  const nh = nextHigh[0];
  const nhSame = nh ? nextHigh.filter((e) => e.time === nh.time) : [];
  const fed = [...usd].filter((e) => /Federal Funds Rate/i.test(e.title)).sort((a, b) => a.time - b.time);
  const fedNext = fed.find((e) => e.time > t);
  const fedLast = [...fed].reverse().find((e) => e.time <= t && e.actual);
  const minutes = usd.find((e) => /FOMC.*Minutes/i.test(e.title) && e.time > t);
  const hiWeek = usd.filter((e) => e.impact === "high");
  const released = hiWeek.filter((e) => e.time <= t).length;
  const cpi = [...usd].filter((e) => /CPI y\/y/i.test(e.title)).sort((a, b) => b.time - a.time)[0];

  const rows = (ccy === "usd" ? usd : events)
    .filter((e) => (when === "up" ? e.time > t : when === "done" ? e.time <= t : true))
    .filter((e) => imp === "any" || e.impact === imp)
    .filter((e) => cat === "all" || categoryOf(e.title) === cat)
    .sort((a, b) => (when === "done" ? b.time - a.time : a.time - b.time));

  const state = cal.unreachable
    ? "disconnected"
    : !cal.data
      ? "connecting"
      : cal.data.stale || cal.data.error
        ? "stale"
        : "live";
  return (
    <Page>
      <PageHeader
        title="Economic calendar"
        subtitle={now ? `${formatIstDay(now)} · ${formatIstTime(now)} IST` : undefined}
        chip={<StatusChip state={state} label={state === "live" ? cal.data?.source : undefined} />}
      />
      <div className="grid grid-cols-4 gap-3 @max-[1100px]:grid-cols-2 @max-[560px]:grid-cols-1">
        <Panel title="Next high impact">
          {nh ? (
            <>
              <b className="block text-[15px] font-semibold">{nh.title}</b>
              {nhSame.slice(1).map((e) => (
                <span key={e.id} className="text-muted-foreground block text-xs">
                  + {e.title}
                </span>
              ))}
              <span className="text-muted-foreground mt-1 block text-xs">
                {formatIstDay(nh.time)} · {formatIstTime(nh.time)} IST
              </span>
              <b className="num mt-1.5 block text-xl font-medium" suppressHydrationWarning>
                {countdown(nh.time - t)}
              </b>
            </>
          ) : (
            <span className="text-muted-foreground text-[13px]">
              {cal.data ? "No more high-impact US releases this week." : "Loading…"}
            </span>
          )}
        </Panel>
        <Panel title="Fed funds rate">
          {fedLast || fedNext ? (
            <>
              <b className="num block text-xl font-medium">{fedLast?.actual ?? fedNext?.previous ?? "—"}</b>
              <span className="text-muted-foreground block text-xs">Upper bound, from the calendar</span>
              {fedNext && (
                <dl className="num m-0 mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Next decision</dt>
                  <dd className="m-0 text-right">
                    {formatIstDay(fedNext.time)} · {formatIstTime(fedNext.time)}
                  </dd>
                  <dt className="text-muted-foreground">Forecast</dt>
                  <dd className="m-0 text-right">{fedNext.forecast ?? "—"}</dd>
                  <dt className="text-muted-foreground">Countdown</dt>
                  <dd className="m-0 text-right" suppressHydrationWarning>
                    {countdown(fedNext.time - t)}
                  </dd>
                </dl>
              )}
              {minutes && (
                <p className="text-muted-foreground m-0 mt-2 text-xs">
                  FOMC minutes {formatIstDay(minutes.time)} · {formatIstTime(minutes.time)}
                </p>
              )}
            </>
          ) : (
            <span className="text-muted-foreground text-[13px]">
              No Fed rate decision on this week&apos;s calendar.
            </span>
          )}
        </Panel>
        <Panel title="This week">
          <b className="num block text-xl font-medium">{hiWeek.length} high impact</b>
          <span className="text-muted-foreground block text-xs">
            {released} released, {hiWeek.length - released} still to come
          </span>
        </Panel>
        <Panel title="Latest CPI y/y">
          {cpi ? (
            <>
              <b className="num block text-xl font-medium">{cpi.actual ?? cpi.forecast ?? "—"}</b>
              <span className="text-muted-foreground block text-xs">
                {cpi.actual ? "Actual" : "Forecast"} · forecast {cpi.forecast ?? "—"} · previous {cpi.previous ?? "—"}
              </span>
              {cpi.actual && cpi.forecast && parseFloat(cpi.actual) !== parseFloat(cpi.forecast) && (
                <Chip tone={parseFloat(cpi.actual) > parseFloat(cpi.forecast) ? "down" : "up"} className="mt-1.5">
                  {parseFloat(cpi.actual) > parseFloat(cpi.forecast) ? "▲ Above forecast" : "▼ Below forecast"}
                </Chip>
              )}
            </>
          ) : (
            <span className="text-muted-foreground text-[13px]">No CPI release on this week&apos;s calendar.</span>
          )}
        </Panel>
      </div>

      <Panel
        title={ccy === "usd" ? "US releases that move gold" : "All releases"}
        right={<span className="text-muted-foreground text-xs">{rows.length} events</span>}
      >
        <div className="mb-3 flex flex-wrap gap-2">
          <Seg
            label="Show"
            value={when}
            onChange={setWhen}
            options={[
              { id: "up", label: "Upcoming" },
              { id: "done", label: "Released" },
              { id: "all", label: "All" },
            ]}
          />
          <Seg
            label="Impact"
            value={imp}
            onChange={setImp}
            options={[
              { id: "any", label: "Any impact" },
              { id: "high", label: "High" },
              { id: "medium", label: "Medium" },
              { id: "low", label: "Low" },
            ]}
          />
          <Seg
            label="Type"
            value={cat}
            onChange={setCat}
            options={[
              { id: "all", label: "All" },
              { id: "inf", label: "CPI and PCE" },
              { id: "job", label: "Jobs" },
              { id: "fed", label: "Fed" },
              { id: "gro", label: "GDP and retail" },
            ]}
          />
          <Seg
            label="Currency"
            value={ccy}
            onChange={setCcy}
            options={[
              { id: "usd", label: "USD" },
              { id: "all", label: "All currencies" },
            ]}
          />
        </div>
        {rows.length === 0 ? (
          cal.data ? (
            <Empty>Nothing matches these filters.</Empty>
          ) : cal.unreachable ? (
            <ErrorNote>Can&apos;t reach the app server. Retrying automatically.</ErrorNote>
          ) : (
            <Loading label="Loading the calendar…" rows={5} />
          )
        ) : (
          <TableWrap>
            <table className="w-full min-w-[640px] border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>Time IST</th>
                  <th className={th}>Event</th>
                  <th className={th}>Impact</th>
                  <th className={cn(th, "text-right")}>Previous</th>
                  <th className={cn(th, "text-right")}>Forecast</th>
                  <th className={cn(th, "text-right")}>Actual</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e, i) => {
                  const d = istDayStart(e.time);
                  const head = i === 0 || d !== istDayStart(rows[i - 1].time);
                  return (
                    <Row
                      key={e.id}
                      e={e}
                      head={head}
                      today={d === istDayStart(t)}
                      past={e.time <= t}
                      hasActuals={cal.data?.hasActuals ?? false}
                    />
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        <p className="text-muted-foreground m-0 mt-3 text-xs">
          Release times follow each country&apos;s schedule, so US releases shift by an hour in IST when US daylight
          saving changes.{" "}
          {cal.data && !cal.data.hasActuals
            ? "This source publishes forecasts and previous figures; actual figures are not in its free feed."
            : ""}
        </p>
      </Panel>
    </Page>
  );
}

function Row({
  e,
  head,
  today,
  past,
  hasActuals,
}: {
  e: CalendarEvent;
  head: boolean;
  today: boolean;
  past: boolean;
  hasActuals: boolean;
}) {
  const c = categoryOf(e.title);
  return (
    <>
      {head && (
        <tr>
          <td colSpan={6} className="text-primary border-b px-2.5 pt-3 pb-1.5 text-xs font-medium">
            {today ? `Today · ${formatIstDay(e.time)}` : formatIstDay(e.time)}
          </td>
        </tr>
      )}
      <tr className={cn(past && "text-muted-foreground")}>
        <td className={cn(td, "num whitespace-nowrap")}>{formatIstTime(e.time)}</td>
        <td className={td}>
          <span className="text-muted-foreground mr-1.5 text-[11px]">{e.currency}</span>
          {e.title}
          {c !== "other" && <Chip className="ml-2">{CAT_LABEL[c]}</Chip>}
        </td>
        <td className={td}>
          <Chip tone={IMPACT_TONE[e.impact]}>{IMPACT_LABEL[e.impact]}</Chip>
        </td>
        <td className={cn(td, "num text-right")}>{e.previous ?? "–"}</td>
        <td className={cn(td, "num text-right")}>{e.forecast ?? "–"}</td>
        <td className={cn(td, "num text-right")}>{e.actual ?? (past && !hasActuals ? "n/a" : "–")}</td>
      </tr>
    </>
  );
}
