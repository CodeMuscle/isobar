"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { useNow } from "@/hooks/use-now";
import { fxWeek, overlapToday, sessionStates } from "@/lib/sessions";
import { formatIstTime, pad2, splitDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

const pct = (ms: number, dayStart: number) => ((ms - dayStart) / 864e5) * 100;

function inTime(ms: number) {
  const d = splitDuration(ms);
  return d.days
    ? `${d.days}d ${d.hours}h`
    : d.hours
      ? `${d.hours}h ${pad2(d.minutes)}m`
      : `${d.minutes}m ${pad2(d.seconds)}s`;
}

/** Live session clock. Computed from each city's own time zone, so it stays right across DST changes. */
export function SessionsCard() {
  const now = useNow();
  if (!now) return <Card aria-label="Market sessions" className="min-h-[220px]" />;

  const { dayStart, sessions } = sessionStates(now);
  const week = fxWeek(now);
  const byId = Object.fromEntries(sessions.map((s) => [s.def.id, s]));
  const overlap = overlapToday(byId.london, byId.newyork);
  const nowPct = pct(now, dayStart);

  return (
    <Card aria-label="Market sessions" data-testid="sessions">
      <div className="flex items-center justify-between gap-2.5">
        <CardTitle>Market sessions · IST</CardTitle>
        <Badge variant={week.open ? "up" : "default"} data-state={week.open ? "live" : "closed"}>
          {week.open
            ? `Forex open · closes in ${inTime(week.next - now)}`
            : `Forex closed · opens in ${inTime(week.next - now)}`}
        </Badge>
      </div>
      <div className="mt-3 grid gap-2.5">
        {sessions.map((s) => (
          <div key={s.def.id}>
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <span className="flex min-w-0 items-center gap-2">
                <b className="font-medium whitespace-nowrap">{s.def.name}</b>
                <Badge variant={s.open ? "up" : "default"}>{s.open ? "Open" : "Closed"}</Badge>
                {s.focus && (
                  <span className="num text-muted-foreground truncate text-[11px]">
                    {formatIstTime(s.focus.start)}–{formatIstTime(s.focus.end)}
                  </span>
                )}
              </span>
              {s.next && (
                <span className="num text-muted-foreground text-[11px] whitespace-nowrap">
                  {s.open ? "closes" : "opens"} in {inTime(s.next - now)}
                </span>
              )}
            </div>
            <div className="bg-muted relative mt-1 h-2.5 overflow-hidden rounded-[5px]">
              {s.today.map((w) => (
                <i
                  key={w.start}
                  className={cn(
                    "absolute inset-y-0 rounded-[5px]",
                    s.open && now >= w.start && now < w.end ? "bg-up" : "bg-accent",
                  )}
                  style={{
                    left: `${pct(w.start, dayStart)}%`,
                    width: `${pct(w.end, dayStart) - pct(w.start, dayStart)}%`,
                  }}
                />
              ))}
              <em className="bg-foreground absolute inset-y-0 z-10 w-0.5" style={{ left: `${nowPct}%` }} />
            </div>
          </div>
        ))}
      </div>
      <div className="num text-muted-foreground mt-1.5 flex justify-between text-[10px]">
        <span>12 AM</span>
        <span>6 AM</span>
        <span>12 PM</span>
        <span>6 PM</span>
        <span>12 AM</span>
      </div>
      {overlap && (
        <p className="text-muted-foreground mt-2 mb-0 text-xs">
          London–New York overlap today:{" "}
          <b className="num text-foreground font-medium">
            {formatIstTime(overlap.start)}–{formatIstTime(overlap.end)}
          </b>
          , usually the busiest hours for gold and indices.
        </p>
      )}
    </Card>
  );
}
