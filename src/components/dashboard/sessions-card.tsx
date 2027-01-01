"use client";

import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/card";
import { useNow } from "@/hooks/use-now";
import { fxWeek, overlapToday, sessionStates } from "@/lib/sessions";
import { formatIstTime, pad2, splitDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

function inTime(ms: number) {
  const d = splitDuration(ms);
  return d.days ? `${d.days}d ${d.hours}h` : `${d.hours}h ${pad2(d.minutes)}m`;
}

/** The three sessions that move gold: Tokyo (Asia), London and New York. */
const GOLD_SESSIONS = ["tokyo", "london", "newyork"];

/** Live session cards. Each city's hours come from its own time zone, so they stay right across DST changes. */
export function SessionsCard() {
  const now = useNow();
  if (!now) return <Card aria-label="Market sessions" className="min-h-[220px]" />;

  const { sessions } = sessionStates(now);
  const week = fxWeek(now);
  const byId = Object.fromEntries(sessions.map((s) => [s.def.id, s]));
  const shown = GOLD_SESSIONS.map((id) => byId[id]).filter(Boolean);
  const openNames = shown.filter((s) => s.open).map((s) => s.def.name);
  const overlap = overlapToday(byId.london, byId.newyork);
  const status = !week.open
    ? `Market closed · opens in ${inTime(week.next - now)}`
    : openNames.length
      ? `${openNames.join(" and ")} open`
      : "Between sessions";

  return (
    <Card aria-label="Market sessions" data-testid="sessions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <CardTitle>Market sessions</CardTitle>
          <span className="text-muted-foreground text-xs" data-state={week.open ? "live" : "closed"}>
            {status}
          </span>
        </div>
        <Link
          href="/session-clock"
          className="text-primary inline-flex min-h-6 items-center text-[13px] no-underline hover:underline"
        >
          Session clock ›
        </Link>
      </div>
      <div className="mt-3.5 grid grid-cols-3 gap-6 @max-[700px]:grid-cols-1">
        {shown.map((s) => {
          const w = s.focus;
          const elapsed = s.open && w ? Math.min(100, ((now - w.start) / (w.end - w.start)) * 100) : 0;
          return (
            <div
              key={s.def.id}
              className={cn("bg-muted rounded-xl border px-4 py-3.5", s.open && "border-up/45 bg-up/5")}
              data-session={s.def.id}
            >
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <span className={cn("size-2 rounded-full", s.open ? "bg-up" : "bg-faint")} />
                {s.def.name}
              </div>
              <div className={cn("mt-1.5 text-xl font-semibold", s.open ? "text-up" : "text-foreground")}>
                {s.open ? "Open" : "Closed"}
              </div>
              {s.next && (
                <div className="num text-[13px]">
                  {s.open ? "closes" : "opens"} in {inTime(s.next - now)}
                </div>
              )}
              {w && (
                <div className="num text-muted-foreground text-xs">
                  {formatIstTime(w.start)}–{formatIstTime(w.end)} IST
                </div>
              )}
              {s.open && (
                <div
                  className="bg-border mt-2.5 h-0.5 overflow-hidden rounded-sm"
                  title="How much of the session has passed"
                >
                  <i className="bg-up block h-full" style={{ width: `${elapsed}%` }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-muted-foreground mt-3 mb-0 text-xs">
        Live from your device clock, shown in IST. Weekdays only, with daylight saving applied.
        {overlap &&
          ` London–New York overlap today ${formatIstTime(overlap.start)}–${formatIstTime(overlap.end)}, usually gold's busiest hours.`}
      </p>
    </Card>
  );
}
