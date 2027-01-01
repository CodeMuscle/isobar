"use client";

import { useMemo, useState } from "react";
import { Chip, Empty, Loading, Page, PageHeader, Panel, Seg } from "@/components/shell/page";
import { LivePrice } from "@/components/shell/live-price";
import { StatusChip } from "@/components/dashboard/status-chip";
import { useCalendar } from "@/hooks/use-calendar";
import { useLive, useMarkets } from "@/hooks/use-history";
import { useNews } from "@/hooks/use-news";
import { useNow } from "@/hooks/use-now";
import { formatNumber } from "@/lib/format";
import { drivers, tag, TOPIC_LABEL, type Tagged, type Topic } from "@/lib/gold-sentiment";
import { formatAge, formatIstDay, formatIstTime } from "@/lib/time";
import type { ContextMarket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { countdown } from "./economic-calendar";

const SENT = {
  1: ["▲ Positive for gold", "up"],
  [-1]: ["▼ Negative for gold", "down"],
  0: ["● Neutral for gold", "muted"],
} as const;

export function FedWatch() {
  const news = useNews();
  const cal = useCalendar();
  const now = useNow();
  const gold = useLive("XAUUSD");
  const mk = useMarkets();
  const [topic, setTopic] = useState<"all" | Topic>("all");
  const [sent, setSent] = useState<"all" | "1" | "-1" | "0">("all");
  const [explainedAt, setExplainedAt] = useState(0);

  const tagged = useMemo(
    () =>
      (news.data?.items ?? [])
        .map(tag)
        .filter((x): x is Tagged => x !== null)
        .sort((a, b) => b.time - a.time),
    [news.data],
  );
  const drv = useMemo(() => drivers(tagged), [tagged]);
  const pos = tagged.filter((t) => t.sentiment === 1).length;
  const neg = tagged.filter((t) => t.sentiment === -1).length;
  const overall = pos > neg * 1.3 ? "Positive" : neg > pos * 1.3 ? "Negative" : "Mixed";
  const shown = tagged.filter(
    (t) => (topic === "all" || t.topics.includes(topic)) && (sent === "all" || String(t.sentiment) === sent),
  );

  const usd = (cal.data?.events ?? []).filter((e) => e.currency === "USD");
  const watch = usd
    .filter((e) => e.impact === "high" && e.time > now)
    .sort((a, b) => a.time - b.time)
    .slice(0, 3);
  const fedNext = usd.find((e) => /Federal Funds Rate/i.test(e.title) && e.time > now);
  const presser = usd.find((e) => /FOMC Press Conference/i.test(e.title) && e.time > now);
  const minutes = usd.find((e) => /FOMC.*Minutes/i.test(e.title) && e.time > now);

  const support = drv.filter((d) => d.score > 0).map((d) => TOPIC_LABEL[d.topic]);
  const against = drv.filter((d) => d.score < 0).map((d) => TOPIC_LABEL[d.topic]);
  const lean =
    support.length > against.length ? "in gold's favour" : against.length > support.length ? "against gold" : "evenly";
  const m = (id: string) => mk.data?.markets.find((x) => x.id === id);

  const state = news.unreachable
    ? "disconnected"
    : !news.data
      ? "connecting"
      : !news.data.configured
        ? "unconfigured"
        : news.data.stale
          ? "stale"
          : "live";
  return (
    <Page>
      <PageHeader
        title="News and Fed watch"
        subtitle={now ? `${formatIstDay(now)} · ${formatIstTime(now)} IST` : undefined}
        chip={
          <StatusChip
            state={state}
            label={state === "live" ? news.data?.source : state === "unconfigured" ? "Add FINNHUB_API_KEY" : undefined}
          />
        }
      />
      <Panel
        title="Why is gold moving?"
        right={
          <button
            type="button"
            onClick={() => setExplainedAt(Date.now())}
            disabled={!tagged.length}
            className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-50"
          >
            Explain gold&apos;s move
          </button>
        }
      >
        <LivePrice />
        <p className="text-muted-foreground m-0 mt-2 text-xs" aria-live="polite">
          {explainedAt
            ? `Rule-based read of ${tagged.length} live headlines at ${formatIstTime(explainedAt)} IST. Headlines are matched to gold's usual drivers by keyword.`
            : "Press Explain for a read of the latest headlines."}
        </p>
        {explainedAt > 0 && (
          <div className="mt-3 grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-5 @max-[900px]:grid-cols-1">
            <div>
              <b className="block text-[15px] font-semibold">The news backdrop leans {lean}</b>
              <p className="m-0 mt-1.5 text-[13px]">
                Gold is {gold.change !== null && gold.change >= 0 ? "up" : "down"}{" "}
                {gold.change !== null ? `$${formatNumber(Math.abs(gold.change))}` : ""}{" "}
                {gold.changePct !== null
                  ? `(${gold.changePct >= 0 ? "+" : "−"}${Math.abs(gold.changePct).toFixed(2)}%)`
                  : ""}{" "}
                today. {support.length ? `Support comes from ${support.join(", ")}. ` : ""}
                {against.length ? `Pressure comes from ${against.join(", ")}. ` : ""}
                The dollar and real yields usually matter most: when both fall, gold tends to rise.
              </p>
              <h4 className="text-muted-foreground mt-3 mb-1.5 text-xs font-medium">What to watch next</h4>
              <ul className="m-0 grid gap-1 pl-4 text-[13px]">
                {watch.length ? (
                  watch.map((e) => (
                    <li key={e.id}>
                      {e.title}, {formatIstDay(e.time)} at {formatIstTime(e.time)} IST
                      {e.forecast ? `, forecast ${e.forecast}` : ""}
                    </li>
                  ))
                ) : (
                  <li>No more high-impact US releases this week.</li>
                )}
              </ul>
            </div>
            <div>
              <h4 className="text-muted-foreground m-0 mb-1.5 text-xs font-medium">Macro drivers</h4>
              <ul className="m-0 grid list-none gap-2.5 p-0">
                {drv.map((d) => (
                  <li key={d.topic} className="text-[13px]">
                    <div className="flex items-center gap-2">
                      <b className="font-medium">{TOPIC_LABEL[d.topic]}</b>
                      <Chip tone={d.score > 0 ? "up" : d.score < 0 ? "down" : "muted"}>
                        {d.score > 0 ? "▲ Supportive" : d.score < 0 ? "▼ Headwind" : "● Neutral"}
                      </Chip>
                    </div>
                    <p className="text-muted-foreground m-0 mt-0.5 text-xs">{d.latest.headline}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-4 gap-6 @max-[1000px]:grid-cols-2 @max-[420px]:grid-cols-1">
        <Metric
          m={m("DXY")}
          fmt={(v) => formatNumber(v, 2)}
          read={(ch) => (ch < 0 ? "Weaker dollar, supportive for gold" : "Firmer dollar, a headwind for gold")}
        />
        <Metric
          m={m("US10Y")}
          fmt={(v) => `${formatNumber(v, 2)}%`}
          bp
          read={(ch) => (ch < 0 ? "Lower yields, supportive for gold" : "Higher yields, a headwind")}
        />
        <Metric
          m={m("US2Y")}
          fmt={(v) => `${formatNumber(v, 2)}%`}
          bp
          read={(ch) => (ch < 0 ? "More cuts priced, supportive" : "Fewer cuts priced, a headwind")}
        />
        <Metric
          m={m("XAGUSD")}
          fmt={(v) => formatNumber(v, 2)}
          read={(ch) => (ch >= 0 ? "Silver up with gold's bid" : "Silver lower: metals under pressure")}
        />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-6 @max-[1000px]:grid-cols-1">
        <Panel
          title="Headlines"
          right={
            <span className="text-muted-foreground text-xs">
              {shown.length} headline{shown.length === 1 ? "" : "s"}
            </span>
          }
        >
          <div className="mb-3 flex flex-wrap gap-2">
            <Seg
              label="Topic"
              value={topic}
              onChange={setTopic}
              options={[
                { id: "all", label: "All" },
                ...(Object.keys(TOPIC_LABEL) as Topic[]).map((t) => ({ id: t, label: TOPIC_LABEL[t] })),
              ]}
            />
            <Seg
              label="Sentiment for gold"
              value={sent}
              onChange={setSent}
              options={[
                { id: "all", label: "Any" },
                { id: "1", label: "Positive" },
                { id: "-1", label: "Negative" },
                { id: "0", label: "Neutral" },
              ]}
            />
          </div>
          {shown.length === 0 ? (
            state === "connecting" ? (
              <Loading label="Loading headlines…" rows={4} />
            ) : (
              <Empty>
                {state === "unconfigured"
                  ? "News needs FINNHUB_API_KEY on the server."
                  : "No headlines match. Only news that touches gold's drivers is listed."}
              </Empty>
            )
          ) : (
            <ul className="m-0 grid list-none gap-0 p-0">
              {shown.slice(0, 40).map((n) => (
                <li key={n.id} className="border-b py-3 last:border-b-0">
                  <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span>{n.topics.map((t) => TOPIC_LABEL[t]).join(" · ") || "Gold"}</span>
                    <span>
                      {now ? `${formatAge(now - n.time)} ago` : ""} · {formatIstTime(n.time)} IST · {n.source}
                    </span>
                    <Chip tone={SENT[n.sentiment][1]}>{SENT[n.sentiment][0]}</Chip>
                  </div>
                  <a
                    href={n.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-0.5 block py-0.5 text-sm font-medium hover:underline"
                  >
                    {n.headline}
                  </a>
                  <p className="text-muted-foreground m-0 mt-0.5 text-xs">{n.why}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="text-muted-foreground m-0 mt-3 text-xs">
            Live headlines from Finnhub. Sentiment for gold is a keyword rule of thumb, not a forecast.
          </p>
        </Panel>
        <div className="grid content-start gap-6 @min-[700px]:@max-[1000px]:grid-cols-2">
          <Panel title="News sentiment for gold">
            <b
              className={cn(
                "block text-xl font-semibold",
                overall === "Positive" ? "text-up" : overall === "Negative" ? "text-down" : "text-amber",
              )}
            >
              {tagged.length ? overall : "—"}
            </b>
            <span className="text-muted-foreground text-xs">
              {pos} positive, {neg} negative and {tagged.length - pos - neg} neutral of {tagged.length} headline
              {tagged.length === 1 ? "" : "s"}
            </span>
          </Panel>
          <Panel title="Fed watch">
            {fedNext ? (
              <dl className="num m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
                <dt className="text-muted-foreground">Rate now</dt>
                <dd className="m-0 text-right">{fedNext.previous ?? "—"}</dd>
                <dt className="text-muted-foreground">Next decision</dt>
                <dd className="m-0 text-right">
                  {formatIstDay(fedNext.time)} · {formatIstTime(fedNext.time)}
                </dd>
                <dt className="text-muted-foreground">Forecast</dt>
                <dd className="m-0 text-right">{fedNext.forecast ?? "—"}</dd>
                <dt className="text-muted-foreground">Countdown</dt>
                <dd className="m-0 text-right" suppressHydrationWarning>
                  {countdown(fedNext.time - now)}
                </dd>
                {presser && (
                  <>
                    <dt className="text-muted-foreground">Powell press conference</dt>
                    <dd className="m-0 text-right">
                      {formatIstDay(presser.time)} · {formatIstTime(presser.time)}
                    </dd>
                  </>
                )}
                {minutes && (
                  <>
                    <dt className="text-muted-foreground">FOMC minutes</dt>
                    <dd className="m-0 text-right">
                      {formatIstDay(minutes.time)} · {formatIstTime(minutes.time)}
                    </dd>
                  </>
                )}
              </dl>
            ) : (
              <p className="text-muted-foreground m-0 text-[13px]">
                No Fed rate decision on this week&apos;s calendar.
              </p>
            )}
            <p className="text-muted-foreground m-0 mt-2.5 text-xs">
              Market-implied odds (CME FedWatch) have no free feed, so they are not shown.
            </p>
          </Panel>
        </div>
      </div>
    </Page>
  );
}

function Metric({
  m,
  fmt,
  read,
  bp,
}: {
  m: ContextMarket | undefined;
  fmt: (v: number) => string;
  read: (ch: number) => string;
  bp?: boolean;
}) {
  const ch = m?.price != null && m.reference ? m.price - m.reference : null;
  return (
    <div className="bg-card shadow-card rounded-xl border px-4 py-3.5">
      <div className="text-muted-foreground text-[13px]">{m?.name ?? "…"}</div>
      {m?.price != null ? (
        <>
          <div className="num mt-1 flex items-baseline gap-2">
            <b className="text-xl font-medium">{fmt(m.price)}</b>
            {ch !== null && (
              <span className={cn("text-xs", ch < 0 ? "text-down" : "text-up")}>
                {bp
                  ? `${ch >= 0 ? "+" : "−"}${Math.abs(ch * 100).toFixed(1)} bp`
                  : `${ch >= 0 ? "+" : "−"}${Math.abs((ch / m.reference!) * 100).toFixed(2)}%`}
              </span>
            )}
          </div>
          <div className="text-muted-foreground mt-0.5 text-xs">{ch !== null ? read(ch) : "No change figure yet"}</div>
        </>
      ) : (
        <div className="text-muted-foreground mt-1 text-xs">{m ? "No free feed for this market" : "Loading…"}</div>
      )}
    </div>
  );
}
