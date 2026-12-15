"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useNow } from "@/hooks/use-now";
import type { NewsState } from "@/hooks/use-news";
import { formatAge, formatIstTime } from "@/lib/time";
import type { FeedState, NewsTag } from "@/lib/types";
import { StatusChip } from "./status-chip";
import { Loading } from "@/components/shell/page";

/** Gold only: headlines tagged gold, or macro (rates, the dollar, inflation), which moves gold. */
const GOLD_TAGS: NewsTag[] = ["XAUUSD", "macro"];
const FILTERS: { id: "all" | NewsTag; label: string }[] = [
  { id: "all", label: "Gold and macro" },
  { id: "XAUUSD", label: "Gold" },
  { id: "macro", label: "Macro" },
];

const TAG_LABEL: Record<NewsTag, string> = {
  XAUUSD: "Gold",
  BTCUSD: "BTC",
  WTOIL: "Oil",
  USTEC: "Nasdaq",
  macro: "Macro",
};

/** Under this age a headline is marked "new". */
const FRESH_MS = 15 * 60_000;

export function NewsPanel({ data, unreachable }: NewsState) {
  const [filter, setFilter] = useState<"all" | NewsTag>("all");
  const now = useNow();

  let state: FeedState;
  let label: string | undefined;
  if (unreachable) {
    state = "disconnected";
    label = "Can't reach the app server";
  } else if (!data) state = "connecting";
  else if (!data.configured) {
    state = "unconfigured";
    label = "No Finnhub key";
  } else if (data.fetchedAt === null) {
    state = "disconnected";
    label = "Finnhub unavailable";
  } else if (data.stale) {
    state = "stale";
    label = now ? `Updated ${formatAge(now - data.fetchedAt)} ago` : undefined;
  } else state = "live";

  const items = (data?.items ?? [])
    .filter((n) => n.tags.some((t) => GOLD_TAGS.includes(t)))
    .filter((n) => filter === "all" || n.tags.includes(filter))
    .slice(0, 25);

  return (
    <Card aria-label="Market news" className="flex flex-col" data-testid="news">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <CardTitle>Market news</CardTitle>
        <StatusChip state={state} label={label} />
      </div>
      <Tabs value={filter} onValueChange={(v) => setFilter(v as "all" | NewsTag)} className="mt-3">
        <TabsList aria-label="News filter" className="flex-wrap">
          {FILTERS.map((f) => (
            <TabsTrigger key={f.id} value={f.id}>
              {f.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <ul className="m-0 mt-2 max-h-[520px] list-none overflow-y-auto p-0">
        {items.map((n) => (
          <li key={n.id} className="border-border border-b py-2.5 last:border-b-0">
            <a
              href={n.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground hover:text-primary text-[13.5px] leading-snug font-medium"
            >
              {n.headline}
            </a>
            <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
              {now > 0 && now - n.time < FRESH_MS && <Badge variant="info">New</Badge>}
              <span className="num">{formatIstTime(n.time)} IST</span>
              {now > 0 && <span>· {formatAge(Math.max(0, now - n.time))} ago</span>}
              {n.source && <span>· {n.source}</span>}
              {n.tags
                .filter((t) => GOLD_TAGS.includes(t))
                .map((t) => (
                  <Badge key={t}>{TAG_LABEL[t]}</Badge>
                ))}
            </div>
          </li>
        ))}
        {items.length === 0 && (
          <li className="text-muted-foreground py-6 text-center text-sm">
            {state === "unconfigured" ? (
              "Add FINNHUB_API_KEY on the server to show headlines."
            ) : state === "connecting" ? (
              <Loading label="Loading headlines…" rows={4} className="text-left" />
            ) : data?.error ? (
              data.error
            ) : (
              "No headlines for this filter yet."
            )}
          </li>
        )}
      </ul>
      <p className="text-muted-foreground m-0 mt-2 text-[11px]">
        Headlines from Finnhub, refreshed every minute: gold and macro stories, matched by keyword. More on{" "}
        <Link href="/fed-watch" className="text-primary no-underline hover:underline">
          News and Fed watch ›
        </Link>
      </p>
    </Card>
  );
}
