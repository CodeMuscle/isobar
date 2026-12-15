"use client";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useNow } from "@/hooks/use-now";
import { nextHighImpact, outcomesFor } from "@/lib/outcomes";
import { formatAge, formatIstDay, formatIstTime, istWeekday, pad2, splitDuration } from "@/lib/time";
import type { CalendarResponse, FeedState } from "@/lib/types";
import { StatusChip } from "./status-chip";

export function calendarState(data: CalendarResponse | null, unreachable: boolean, loading: boolean): FeedState {
  if (loading && !data) return "connecting";
  if (!data || data.fetchedAt === null) return "disconnected";
  if (unreachable || data.stale) return "stale";
  return "live";
}

const Tri = ({ up }: { up: boolean }) => (
  <svg viewBox="0 0 16 16" className="size-4 flex-none" aria-hidden>
    {up ? <path d="M2 12h12L8 3z" fill="#3ecf8e" /> : <path d="M2 4h12L8 13z" fill="#f0626e" />}
  </svg>
);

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
  const next = data && now ? nextHighImpact(data.events, now) : null;
  const ev = next?.event;
  const d = splitDuration(ev && now ? ev.time - now : 0);
  const outcomes = ev ? outcomesFor(ev) : null;
  const freshness =
    state === "stale" && data?.fetchedAt && now ? `Calendar updated ${formatAge(now - data.fetchedAt)} ago` : null;

  return (
    <Card
      aria-label="Next high-impact release"
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-8 gap-y-[18px] @max-[768px]:grid-cols-1 @max-[640px]:p-4"
      data-testid="news-band"
    >
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-[13px]">
            {ev ? `Next release · ${istWeekday(ev.time)}` : "Next release"}
          </span>
          <Badge variant="down">High impact</Badge>
          {state !== "live" && <StatusChip state={state} label={freshness ?? undefined} />}
        </div>
        <h2 className="mt-2 mb-1 text-[28px] leading-[1.15] font-semibold tracking-[-0.01em] @max-[640px]:text-[22px]">
          {ev
            ? ev.title
            : state === "disconnected"
              ? "Economic calendar unavailable"
              : state === "connecting"
                ? "Loading calendar…"
                : "No high-impact news left in this feed"}
        </h2>
        {ev && next ? (
          <>
            <div className="text-muted-foreground">
              {ev.currency}
              {next.group.length > 1 &&
                ` · with ${next.group
                  .slice(1)
                  .map((e) => e.title)
                  .join(", ")}`}
            </div>
            <div>
              {formatIstDay(ev.time)} · <b className="font-medium">{formatIstTime(ev.time)}</b>{" "}
              <span className="text-muted-foreground">IST</span>
            </div>
          </>
        ) : (
          <div className="text-muted-foreground text-sm">
            {state === "disconnected"
              ? `Couldn't reach the calendar source${data?.error ? ` (${data.error})` : ""}. Retrying automatically.`
              : null}
          </div>
        )}
      </div>

      <div
        className="num flex items-start gap-1 @max-[640px]:justify-between"
        role="timer"
        aria-live="off"
        data-testid="countdown"
      >
        {(
          [
            [d.days, "days"],
            [d.hours, "hours"],
            [d.minutes, "min"],
            [d.seconds, "sec"],
          ] as const
        ).map(([v, label], i) => (
          <div key={label} className="flex items-start gap-1 @max-[640px]:flex-1">
            {i > 0 && <i className="text-muted-foreground pt-1 text-[28px] not-italic">:</i>}
            <div className="w-[82px] text-center @max-[640px]:w-auto @max-[640px]:flex-1">
              <b
                className={`block text-[40px] leading-[1.1] font-medium @max-[640px]:text-[34px] ${ev ? "" : "text-muted-foreground"}`}
              >
                {ev ? pad2(v) : "--"}
              </b>
              <span className="text-muted-foreground text-[11px]">{label}</span>
            </div>
          </div>
        ))}
      </div>

      {ev && next && (
        <div className="col-span-full grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)] gap-3 @max-[1240px]:grid-cols-2 @max-[640px]:grid-cols-1">
          {next.group.slice(0, 2).map((e) => (
            <div key={e.id} className="bg-muted rounded-[10px] px-3.5 py-2.5">
              <b className="mb-1 block text-[13px] font-medium">{e.title}</b>
              <div className="flex gap-6">
                <span>
                  <small className="text-muted-foreground block text-[11px]">Forecast</small>
                  <i className="num text-lg font-medium not-italic">{e.forecast ?? "–"}</i>
                </span>
                <span>
                  <small className="text-muted-foreground block text-[11px]">Previous</small>
                  <i className="num text-muted-foreground text-lg font-medium not-italic">{e.previous ?? "–"}</i>
                </span>
              </div>
            </div>
          ))}
          <div className="bg-muted flex flex-col gap-1.5 rounded-[10px] px-3.5 py-2.5 text-[13px]">
            {outcomes ? (
              outcomes.map((o) => (
                <p key={o.direction} className="m-0 flex items-baseline gap-2">
                  <Tri up={o.currencyUp} />
                  <b className="flex-none font-medium">{o.label}</b>
                  <span className="text-muted-foreground">{o.effect}</span>
                </p>
              ))
            ) : (
              <p className="text-muted-foreground m-0">No forecast published, so there is no higher/lower read yet.</p>
            )}
            <span className="text-faint text-[11px]">Typical reaction, not a prediction.</span>
          </div>
        </div>
      )}
    </Card>
  );
}
