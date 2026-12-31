"use client";

import { Fragment, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useNow } from "@/hooks/use-now";
import Link from "next/link";
import { GOLD_CURRENCY, nextHighImpact } from "@/lib/outcomes";
import { formatAge, formatIstDay, formatIstTime, istDayStart } from "@/lib/time";
import type { CalendarResponse, Impact } from "@/lib/types";
import { cn } from "@/lib/utils";
import { calendarState } from "./news-band";
import { StatusChip } from "./status-chip";
import { Loading } from "@/components/shell/page";

const DOT: Record<Impact, string> = {
  high: "bg-down",
  medium: "bg-amber",
  low: "bg-faint",
  holiday: "bg-faint",
};

export function CalendarPanel({
  data,
  unreachable,
  loading,
}: {
  data: CalendarResponse | null;
  unreachable: boolean;
  loading: boolean;
}) {
  const [tab, setTab] = useState<"up" | "past">("up");
  const now = useNow();
  const state = calendarState(data, unreachable, loading);
  // Gold only: the home calendar keeps US releases; the full calendar page has every currency.
  const events = (data?.events ?? []).filter((e) => e.currency === GOLD_CURRENCY);
  const list = now
    ? tab === "up"
      ? events.filter((e) => e.time > now)
      : events.filter((e) => e.time <= now).reverse()
    : [];
  const next = now ? nextHighImpact(events, now, GOLD_CURRENCY) : null;
  const today = now ? istDayStart(now) : 0;

  const rows = list.map((e, i) => {
    const day = formatIstDay(e.time);
    return {
      e,
      day,
      header: i === 0 || formatIstDay(list[i - 1].time) !== day,
    };
  });
  return (
    <Card aria-label="Economic calendar" className="flex flex-col" data-testid="calendar">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <CardTitle>Today and upcoming{now ? ` · ${formatIstDay(now)}` : ""}</CardTitle>
        <div className="flex items-center gap-3">
          <Link
            href="/economic-calendar"
            className="text-primary inline-flex min-h-6 items-center text-[13px] no-underline hover:underline"
          >
            Full calendar ›
          </Link>
          <Tabs value={tab} onValueChange={(v) => setTab(v as "up" | "past")}>
            <TabsList>
              <TabsTrigger value="up">Upcoming</TabsTrigger>
              <TabsTrigger value="past">Past</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>
      <div className="mt-2.5 max-h-[460px] overflow-y-auto max-lg:max-h-none">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time IST</TableHead>
              <TableHead>Event</TableHead>
              <TableHead className="text-right">Forecast</TableHead>
              <TableHead className="text-right @max-[560px]:hidden">Previous</TableHead>
              <TableHead className="text-right">Actual</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ e, day, header }) => {
              const isToday = e.time >= today && e.time < today + 864e5;
              return (
                <Fragment key={e.id}>
                  {header && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-primary border-0 px-1.5 pt-3 pb-1 text-xs">
                        {isToday ? "Today · " : ""}
                        {day}
                      </TableCell>
                    </TableRow>
                  )}
                  <TableRow
                    className={cn(tab === "up" && next?.event.time === e.time && e.impact === "high" && "bg-primary/7")}
                  >
                    <TableCell className="num whitespace-nowrap">{formatIstTime(e.time)}</TableCell>
                    <TableCell>
                      <span className={cn("mr-1.5 inline-block size-[7px] rounded-full", DOT[e.impact])} />
                      <Badge>{e.currency}</Badge> {e.title}
                    </TableCell>
                    <TableCell className="num text-right">{e.forecast ?? "–"}</TableCell>
                    <TableCell className="num text-right @max-[560px]:hidden">{e.previous ?? "–"}</TableCell>
                    <TableCell className="num text-right">
                      {e.actual ?? (
                        <span title={data?.hasActuals ? "Not released yet" : "Source has no actuals"}>–</span>
                      )}
                    </TableCell>
                  </TableRow>
                </Fragment>
              );
            })}
            {list.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="text-muted-foreground">
                  {state === "disconnected" ? (
                    "Calendar unavailable. Retrying automatically."
                  ) : state === "connecting" ? (
                    <Loading label="Loading the calendar…" />
                  ) : tab === "past" ? (
                    "Nothing released yet in this feed."
                  ) : (
                    "No more US events in this feed."
                  )}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span>
          <span className="bg-down mr-1 inline-block size-2 rounded-full" />
          high
        </span>
        <span>
          <span className="bg-amber mr-1 inline-block size-2 rounded-full" />
          medium
        </span>
        <span>
          <span className="bg-faint mr-1 inline-block size-2 rounded-full" />
          low impact
        </span>
        <span>US releases, the ones that move gold</span>
        <span className="ml-auto flex items-center gap-1.5">
          <StatusChip
            state={state}
            label={
              state === "live" && data?.fetchedAt && now
                ? `Updated ${formatAge(now - data.fetchedAt)} ago`
                : state === "stale" && data?.fetchedAt && now
                  ? `Stale · ${formatAge(now - data.fetchedAt)} old`
                  : undefined
            }
          />
        </span>
      </div>
      {data && !data.hasActuals && tab === "past" && (
        <p className="text-faint mt-1.5 mb-0 text-xs">This source doesn&apos;t publish actual figures.</p>
      )}
    </Card>
  );
}
