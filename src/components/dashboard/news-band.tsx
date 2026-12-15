"use client";

import { Card } from "@/components/ui/card";
import { useNow } from "@/hooks/use-now";
import { GOLD_CURRENCY, nextHighImpact, outcomesFor } from "@/lib/outcomes";
import { formatAge, formatIstDay, formatIstTime, istWeekday, pad2, splitDuration } from "@/lib/time";
import type { CalendarResponse, FeedState } from "@/lib/types";
import { cn } from "@/lib/utils";
import { StatusChip } from "./status-chip";

export function calendarState(data: CalendarResponse | null, unreachable: boolean, loading: boolean): FeedState {
  if (loading && !data) return "connecting";
  if (!data || data.fetchedAt === null) return "disconnected";
  if (unreachable || data.stale) return "stale";
  return "live";
}

const Tri = ({ up }: { up: boolean }) => (
  <svg viewBox="0 0 16 16" className="size-[18px] flex-none" aria-hidden>
    {up ? <path d="M2 12h12L8 3z" fill="var(--up)" /> : <path d="M2 4h12L8 13z" fill="var(--down)" />}
  </svg>
);

/** The next high-impact US release (the news that moves gold), with a countdown and the usual reaction. */
export function NewsBand({
  data,
  unreachable,
  loading,
}: {
  data: CalendarResponse | null;
  unreachable: boolean;
  loading: boolean;
}) {
  const now = useNow();
  const state = calendarState(data, unreachable, loading);
  const next = data && now ? nextHighImpact(data.events, now, GOLD_CURRENCY) : null;
  const ev = next?.event;
  const d = splitDuration(ev && now ? ev.time - now : 0);
  const outcomes = ev ? outcomesFor(ev) : null;
  const freshness =
    state === "stale" && data?.fetchedAt && now ? `Calendar updated ${formatAge(now - data.fetchedAt)} ago` : null;

  return (
    <Card
      aria-label="Next high-impact release"
      className={cn(
        "border-l-primary grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-7 gap-y-4 border-l-[3px] py-5 pr-6 pl-[22px]",
        "@min-[1500px]:grid-cols-[minmax(230px,1.25fr)_minmax(0,1.7fr)_minmax(220px,1fr)_minmax(200px,.8fr)]",
        "@max-[820px]:grid-cols-1 @max-[640px]:p-4",
      )}
      data-testid="news-band"
    >
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-primary text-xs font-semibold tracking-[.14em] uppercase">
            {ev ? `Next news · ${istWeekday(ev.time)}` : "Next news"}
          </span>
          <span className="border-down/45 bg-down/10 text-down-soft rounded-md border px-[9px] py-[3px] text-[11px] font-semibold tracking-[.1em] uppercase">
            High impact
          </span>
          {state !== "live" && <StatusChip state={state} label={freshness ?? undefined} />}
        </div>
        <h2 className="mt-2.5 mb-1.5 text-[30px] leading-[1.1] font-bold tracking-[-0.01em] @max-[640px]:text-2xl">
          {ev
            ? ev.title
            : state === "disconnected"
              ? "Economic calendar unavailable"
              : state === "connecting"
                ? "Loading calendar…"
                : "No high-impact US news left in this feed"}
        </h2>
        {ev && next ? (
          <>
            {next.group.length > 1 && (
              <div className="text-muted-foreground">
                {next.group
                  .slice(1)
                  .map((e) => `+ ${e.title}`)
                  .join(" ")}
              </div>
            )}
            <div>
              {formatIstDay(ev.time)} · <b className="font-semibold">{formatIstTime(ev.time)}</b>{" "}
              <span className="text-muted-foreground">IST</span>
            </div>
          </>
        ) : (
          <div className="text-muted-foreground text-sm">
            {state === "disconnected"
              ? `Couldn't reach the calendar source${data?.error ? ` (${data.error})` : ""}. Retrying automatically.`
              : "US releases move gold most, so this band follows them."}
          </div>
        )}
      </div>

      <div
        className="num flex items-start justify-center gap-2.5 @max-[820px]:justify-between @max-[820px]:gap-1"
        role="timer"
        aria-live="off"
        data-testid="countdown"
      >
        {(
          [
            [d.days, "Days"],
            [d.hours, "Hrs"],
            [d.minutes, "Min"],
            [d.seconds, "Sec"],
          ] as const
        ).map(([v, label], i) => (
          <div key={label} className="contents">
            {i > 0 && (
              <i
                aria-hidden
                className="flex h-12 w-1.5 flex-none flex-col justify-center gap-3 @max-[640px]:h-9 @max-[640px]:w-1 @max-[640px]:gap-2 @min-[1500px]:h-[60px]"
              >
                <span className="bg-strong-border size-1.5 rounded-full @max-[640px]:size-1" />
                <span className="bg-strong-border size-1.5 rounded-full @max-[640px]:size-1" />
              </i>
            )}
            <div className="min-w-[72px] text-center @max-[820px]:min-w-0 @max-[820px]:flex-1">
              <b
                className={cn(
                  "block text-5xl leading-none font-semibold tracking-[-0.03em] @max-[640px]:text-4xl @min-[1500px]:text-6xl",
                  !ev && "text-muted-foreground",
                )}
              >
                {ev ? pad2(v) : "--"}
              </b>
              <span className="text-muted-foreground mt-3 block font-sans text-[11px] font-medium tracking-[.2em] uppercase @max-[640px]:mt-2 @max-[640px]:tracking-[.1em]">
                {label}
              </span>
            </div>
          </div>
        ))}
      </div>

      {ev && next && (
        <>
          <div className="grid gap-2">
            {next.group.slice(0, 3).map((e) => (
              <div key={e.id} className="bg-muted rounded-xl border px-4 py-2">
                <b className="block text-[13px] font-semibold">{e.title}</b>
                {e.forecast || e.previous ? (
                  <div className="flex gap-9">
                    <span>
                      <small className="text-muted-foreground mt-0.5 block text-[10px] font-semibold tracking-[.14em] uppercase">
                        Forecast
                      </small>
                      <i className="num block text-[19px] leading-tight font-semibold not-italic">
                        {e.forecast ?? "–"}
                      </i>
                    </span>
                    <span>
                      <small className="text-muted-foreground mt-0.5 block text-[10px] font-semibold tracking-[.14em] uppercase">
                        Previous
                      </small>
                      <i className="num text-muted-foreground block text-[19px] leading-tight font-semibold not-italic">
                        {e.previous ?? "–"}
                      </i>
                    </span>
                  </div>
                ) : (
                  <span className="text-muted-foreground mt-1 block text-xs">
                    No figures. Markets react to the tone.
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="grid gap-2.5">
            {outcomes ? (
              outcomes.map((o) => {
                const goldUp = !o.currencyUp;
                return (
                  <div
                    key={o.direction}
                    className={cn(
                      "flex items-center gap-3.5 rounded-xl border px-4 py-2.5",
                      goldUp ? "border-up/40 bg-up/8" : "border-down/40 bg-down/8",
                    )}
                  >
                    <Tri up={goldUp} />
                    <span>
                      <b className="block text-[15px] leading-tight font-bold">{o.label}</b>
                      <span className="text-dim-foreground block text-xs">{o.effect}</span>
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="bg-muted rounded-xl border px-4 py-2.5 text-[13px]">
                <b className="block font-semibold">No forecast published</b>
                <span className="text-muted-foreground text-xs">
                  So there is no higher or lower read yet. Gold usually moves on the surprise.
                </span>
              </div>
            )}
            <span className="text-faint text-[11px]">Typical reaction, not a prediction.</span>
          </div>
        </>
      )}
    </Card>
  );
}
