"use client";

import { openTradeDetail } from "@/hooks/use-chats";
import { useState } from "react";
import Link from "next/link";
import { ChevronRightIcon, PlusIcon, ShieldCheckIcon, SparklesIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Seg } from "@/components/shell/page";
import { guardStateStore, guardStore, useAccount } from "@/hooks/use-account";
import { useLive } from "@/hooks/use-history";
import { executeClose, executeOpen, lockBlock, tradeRuleChecks } from "@/hooks/use-trading";
import { useNow } from "@/hooks/use-now";
import { entryBlock, guardChecks, pnlAt, plannedRR, stats } from "@/lib/account";
import { progress, type Position } from "@/lib/desk";
import { formatNumber, signed } from "@/lib/format";
import { isUsable } from "@/lib/freshness";
import { instrumentMeta } from "@/lib/instruments";
import { GOLD_CURRENCY, nextHighImpact } from "@/lib/outcomes";
import { PAPER_LOTS, SEQUENCE_MAX } from "@/lib/sequence";
import { istDayStart } from "@/lib/time";
import type { CalendarEvent, InstrumentSnapshot } from "@/lib/types";
import { useMarketStream } from "@/hooks/market-stream";
import { cn } from "@/lib/utils";

const money = (v: number) => signed(v, 2, "$");
const usd = (v: number) => `$${formatNumber(v, 2)}`;

/** Live price for a position's symbol, or null while its feed can't be used. */
function useLivePrices() {
  const { instruments } = useMarketStream();
  return (p: Position): { price: number | null; snap: InstrumentSnapshot | undefined } => {
    const snap = instruments[p.symbol];
    return { price: snap?.price ?? null, snap };
  };
}

/** Open paper positions with their live P&L and how far each is from stop to target. */
export function OpenPositionsCard() {
  const { desk, ready, summary } = useAccount();
  const live = useLivePrices();
  const rows = desk.open.map((p) => {
    const { price, snap } = live(p);
    const meta = instrumentMeta(p.symbol);
    return {
      p,
      meta,
      price,
      snap,
      pl: price === null ? null : pnlAt(p, price) + (p.manage?.banked ?? 0),
      prog: price === null ? null : progress(p, price),
    };
  });
  const missing = rows.filter((r) => r.pl === null).length;
  const cols = "grid grid-cols-[minmax(120px,1.5fr)_.8fr_1fr_1fr_1fr_minmax(96px,1fr)_32px] items-center gap-4";

  return (
    <Card aria-label="Open positions" className="flex flex-col" data-testid="open-positions">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CardTitle>Open positions</CardTitle>
          <span className="bg-muted text-muted-foreground num rounded-lg px-2 py-px text-xs">{desk.open.length}</span>
        </div>
        <div className="flex items-center gap-2.5 text-[13px]">
          <span className="text-muted-foreground">Floating</span>
          <b
            className={cn(
              "num text-[15px] font-semibold",
              missing ? "" : summary.floating >= 0 ? "text-up" : "text-down",
            )}
          >
            {money(summary.floating)}
          </b>
          <Badge>Paper</Badge>
        </div>
      </div>
      <div className="mt-3.5" role="table" aria-label="Open paper positions">
        <div
          role="row"
          className={cn(cols, "text-muted-foreground border-b px-1 pb-2.5 text-xs font-medium @max-[700px]:hidden")}
        >
          <span role="columnheader">Market</span>
          <span role="columnheader">Size</span>
          <span role="columnheader">Entry</span>
          <span role="columnheader">Now</span>
          <span role="columnheader">Stop</span>
          <span role="columnheader" className="text-right">
            P&amp;L
          </span>
          <span role="columnheader">
            <span className="sr-only">Close</span>
          </span>
        </div>
        {rows.map(({ p, meta, price, snap, pl, prog }) => (
          <div key={p.id} role="row" className="border-b px-1 py-3 last:border-b-0" data-testid="position">
            <div className={cn(cols, "@max-[700px]:grid-cols-[minmax(0,1fr)_auto_32px] @max-[700px]:gap-y-1")}>
              <span role="cell" className={cn("border-l-2 pl-3", p.side > 0 ? "border-up" : "border-down")}>
                <button
                  type="button"
                  className="hover:text-primary block min-h-6 text-left font-semibold hover:underline"
                  aria-label={`Details of ${p.symbol} ${p.side > 0 ? "long" : "short"}`}
                  onClick={() => openTradeDetail(p.id)}
                >
                  {p.symbol}
                </button>
                <span className={cn("text-[13px]", p.side > 0 ? "text-up" : "text-down")}>
                  {p.side > 0 ? "Long" : "Short"}
                  {p.strategy ? <span className="text-muted-foreground"> · {p.strategy}</span> : null}
                </span>
              </span>
              <span role="cell" className="num text-soft-foreground text-[13px] @max-[700px]:hidden">
                {p.lots.toFixed(2)} lot
              </span>
              <span role="cell" className="num text-soft-foreground text-[13px] @max-[700px]:hidden">
                {formatNumber(p.entry, meta.decimals)}
              </span>
              <span role="cell" className="num text-soft-foreground text-[13px] @max-[700px]:hidden">
                {price === null ? "—" : formatNumber(price, meta.decimals)}
              </span>
              <span role="cell" className="num text-soft-foreground text-[13px] @max-[700px]:hidden">
                {p.stop === null ? "None" : formatNumber(p.stop, meta.decimals)}
              </span>
              <b
                role="cell"
                className={cn(
                  "num text-right font-semibold",
                  pl === null ? "text-muted-foreground" : pl >= 0 ? "text-up" : "text-down",
                )}
              >
                {pl === null ? "No live price" : money(pl)}
              </b>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                disabled={price === null}
                title={
                  price === null ? "Needs a live price to close" : `Close at ${formatNumber(price, meta.decimals)}`
                }
                aria-label={`Close ${p.symbol} position`}
                onClick={() => executeClose(p, snap, "manual")}
              >
                <XIcon />
              </Button>
              <span className="num text-muted-foreground col-span-full hidden text-xs @max-[700px]:block">
                {p.lots.toFixed(2)} lot · in {formatNumber(p.entry, meta.decimals)}
                {price !== null && ` · now ${formatNumber(price, meta.decimals)}`}
                {p.stop !== null && ` · stop ${formatNumber(p.stop, meta.decimals)}`}
              </span>
            </div>
            {prog !== null && (
              <div
                className="bg-border mt-2.5 h-0.5 w-full max-w-[min(100%,260px)] overflow-hidden rounded-sm"
                title="Progress from entry to target"
              >
                <i className={cn("block h-full", (pl ?? 0) >= 0 ? "bg-up" : "bg-down")} style={{ width: `${prog}%` }} />
              </div>
            )}
          </div>
        ))}
        {ready && rows.length === 0 && (
          <p className="text-muted-foreground m-0 py-6 text-center text-[13px]">
            No open paper trades. Use + on the paper desk, a signal or the bot to open one.
          </p>
        )}
      </div>
      <p className="text-muted-foreground mt-auto mb-0 pt-3 text-xs">
        Bar shows progress from stop to target. Prices are live; every paper trade is {PAPER_LOTS.toFixed(2)} lot.{" "}
        <Link href="/positions" className="text-primary no-underline hover:underline">
          All positions ›
        </Link>
      </p>
    </Card>
  );
}

type Range = "today" | "week" | "all";

/** Today's paper result, performance, a rule-based insight and the risk monitor. */
export function PaperDesk({ events }: { events: CalendarEvent[] }) {
  const { desk, ready, summary, settings, now } = useAccount();
  const [guard] = guardStore.use();
  const [gs] = guardStateStore.use();
  const xau = useLive("XAUUSD");
  const [range, setRange] = useState<Range>("today");
  const live = useLivePrices();

  const total = summary.bookedToday + summary.floating;
  const pct = summary.dayStartBalance > 0 ? (total / summary.dayStartBalance) * 100 : 0;
  const from = range === "today" ? istDayStart(now) : range === "week" ? istDayStart(now) - 6 * 864e5 : 0;
  const inRange = desk.closed.filter((t) => t.closedAt >= from);
  const st = stats(inRange, settings.startBalance);
  const rrs = [...desk.open.filter((p) => p.openedAt >= from), ...inRange]
    .map(plannedRR)
    .filter((x): x is number => x !== null);
  const avgRR = rrs.length ? rrs.reduce((a, b) => a + b, 0) / rrs.length : null;

  const checks = guardChecks(summary, guard, gs, xau.snap?.spread ?? null, events, now, money);
  const block = gs.stopped ? "Automated trading is stopped" : entryBlock(checks, gs);
  const lossLimit = (summary.dayStartBalance * guard.dailyLossPct) / 100;
  const insight = deskInsight(desk.open, live, events, now);

  return (
    <Card aria-label="Paper desk" className="flex flex-col" data-testid="paper-desk">
      <div className="flex items-center justify-between gap-2.5">
        <CardTitle className="text-foreground text-base font-semibold">Paper desk</CardTitle>
        <div className="flex items-center gap-2">
          <Badge variant={desk.open.length ? "up" : "default"}>{desk.open.length} open</Badge>
          <NewTrade />
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-end gap-x-3 gap-y-1">
        <div
          className={cn(
            "num text-[40px] leading-[1.05] font-semibold tracking-[-0.02em] @max-[640px]:text-[34px]",
            total >= 0 ? "text-up" : "text-down",
          )}
        >
          {ready ? money(total) : "—"}
        </div>
        <Badge variant={total >= 0 ? "up" : "down"} className="mb-1.5">
          {signed(pct, 2)}%
        </Badge>
      </div>
      <div className="text-muted-foreground text-[13px]">Today&apos;s total P&amp;L</div>

      <div className="mt-3.5 grid grid-cols-2 gap-6">
        {(
          [
            ["Realized P&L", summary.bookedToday, `${summary.closedToday} closed today`],
            ["Unrealized P&L", summary.floating, `${summary.openCount} open`],
          ] as const
        ).map(([label, v, sub]) => (
          <div key={label} className="bg-muted rounded-xl border px-4 py-3">
            <div className="text-muted-foreground text-[13px]">{label}</div>
            <div className={cn("num text-2xl font-semibold @max-[400px]:text-xl", v >= 0 ? "text-up" : "text-down")}>
              {money(v)}
            </div>
            <div className="text-muted-foreground text-xs">{sub}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 border-t pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b className="text-[15px] font-semibold">Trading performance</b>
          <Seg
            label="Performance range"
            value={range}
            onChange={setRange}
            options={[
              { id: "today", label: "Today" },
              { id: "week", label: "7 days" },
              { id: "all", label: "All" },
            ]}
          />
        </div>
        <div className="mt-3 grid grid-cols-3 divide-x @max-[380px]:grid-cols-1 @max-[380px]:divide-x-0">
          <div className="pr-3">
            <div className="num text-[28px] leading-tight font-semibold">
              {st.winRate === null ? "—" : `${Math.round(st.winRate)}%`}
            </div>
            <div className="text-muted-foreground text-[13px]">Win rate</div>
            <div className="text-faint text-xs">
              {st.trades ? `${st.wins} of ${st.trades} closed` : "No closed trades"}
            </div>
          </div>
          <div className="px-3 @max-[380px]:px-0">
            <div className="num text-[28px] leading-tight font-semibold">
              {avgRR === null ? "—" : `1:${avgRR.toFixed(1)}`}
            </div>
            <div className="text-muted-foreground text-[13px]">Avg. R:R</div>
            <div className="text-faint text-xs">Planned, per trade</div>
          </div>
          <div className="pl-3 @max-[380px]:pl-0">
            <div className="num text-[28px] leading-tight font-semibold">{summary.sequence.taken}</div>
            <div className="text-muted-foreground text-[13px]">Trades today</div>
            <div className="text-faint text-xs" title={summary.sequence.detail}>
              Max {SEQUENCE_MAX} a day · {summary.sequence.label}
            </div>
          </div>
        </div>
      </div>

      <Link
        href="/ai-brief"
        className="border-primary/35 bg-primary/7 hover:bg-primary/12 mt-4 flex items-center gap-3.5 rounded-xl border px-4 py-3 no-underline"
      >
        <SparklesIcon className="text-primary size-5 flex-none" aria-hidden />
        <span className="min-w-0 flex-1">
          <b className="text-primary block text-sm font-semibold">Trading insight</b>
          <span className="text-foreground text-[13px]">{insight}</span>
        </span>
        <ChevronRightIcon className="text-primary size-4 flex-none" aria-hidden />
      </Link>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3.5 text-[13px]">
        <span className="flex items-center gap-2 font-medium">
          <ShieldCheckIcon className={cn("size-4", block ? "text-down" : "text-up")} aria-hidden />
          Risk monitor
        </span>
        <span className="text-muted-foreground">
          Open risk <b className="num text-foreground font-semibold">{usd(summary.openRisk)}</b>
        </span>
        <span className="text-muted-foreground">
          Daily loss limit <b className="num text-foreground font-semibold">{usd(lossLimit)}</b>
        </span>
        <Link
          href="/risk-guard"
          className="ml-auto inline-flex min-h-6 items-center no-underline"
          title={block ?? "Every limit passes"}
        >
          <Badge variant={block ? "down" : "up"}>{block ? "New trades blocked" : "Within limits"}</Badge>
        </Link>
      </div>
      <p className="text-faint mt-2.5 mb-0 text-xs">
        Paper account in this browser, on live prices. Open risk is the loss if every stop is hit from here.
      </p>
    </Card>
  );
}

/** A rule-based line (not AI, not advice): news soon, the trade closest to target, or the sequence rule. */
function deskInsight(
  open: Position[],
  live: (p: Position) => { price: number | null },
  events: CalendarEvent[],
  now: number,
): string {
  if (!now) return "Loading…";
  const next = nextHighImpact(events, now, GOLD_CURRENCY);
  if (next && open.length) {
    const hrs = (next.event.time - now) / 36e5;
    if (hrs <= 24) {
      const when = hrs < 1 ? `in ${Math.max(1, Math.round(hrs * 60))} minutes` : `in about ${Math.round(hrs)} hours`;
      return `${next.event.title} lands ${when}. Consider tightening stops before it.`;
    }
  }
  const prog = open
    .map((p) => {
      const { price } = live(p);
      return { p, v: price === null ? null : progress(p, price) };
    })
    .filter((x): x is { p: Position; v: number } => x.v !== null)
    .sort((a, b) => b.v - a.v)[0];
  if (prog) {
    const name = prog.p.symbol === "XAUUSD" ? "Gold" : prog.p.symbol;
    return `${name} ${prog.p.side > 0 ? "long" : "short"} is ${Math.round(prog.v)}% of the way from stop to target.`;
  }
  if (next) return `Next high-impact US release: ${next.event.title}. The AI market brief has today's read.`;
  return "No open trades. The AI market brief has today's read on gold.";
}

/** A gold paper trade at the live price: always PAPER_LOTS, through the same checks as the bot. */
function NewTrade() {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<1 | -1>(1);
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const live = useLive("XAUUSD");
  const price = isUsable(live.state) ? live.price : null;
  // Re-render when the rules or the lock change.
  guardStore.use();
  guardStateStore.use();
  const now = useNow();
  const num = (v: string) => (v && Number(v) > 0 ? Number(v) : null);
  const ruleChecks =
    open && price !== null && now
      ? tradeRuleChecks({ symbol: "XAUUSD", side, stop: num(stop), target: num(target) }, price, now)
      : [];
  const locked = open ? lockBlock() : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (price === null) return setError("No live gold price right now.");
    const s = stop ? Number(stop) : null;
    const t = target ? Number(target) : null;
    if ((s !== null && !(s > 0)) || (t !== null && !(t > 0)))
      return setError("Stop and target must be positive prices.");
    const r = executeOpen({ symbol: "XAUUSD", side, stop: s, target: t, origin: "desk" }, live.snap, live.state);
    if (!r.ok) return setError(r.error);
    setOpen(false);
    setStop("");
    setTarget("");
    setError(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), setError(null))}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="icon" className="size-8" aria-label="New paper trade">
          <PlusIcon />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New gold paper trade</DialogTitle>
          <DialogDescription>
            {PAPER_LOTS.toFixed(2)} lot XAUUSD at the live price. The risk guard and the trade sequence rule apply.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Live price</span>
            <b className="num">{price === null ? "Unavailable" : formatNumber(price, 2)}</b>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={side === 1 ? "up" : "secondary"} onClick={() => setSide(1)}>
              Long
            </Button>
            <Button type="button" variant={side === -1 ? "down" : "secondary"} onClick={() => setSide(-1)}>
              Short
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="stop">Stop</Label>
              <Input
                id="stop"
                inputMode="decimal"
                placeholder="optional"
                value={stop}
                onChange={(e) => setStop(e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="target">Target</Label>
              <Input
                id="target"
                inputMode="decimal"
                placeholder="optional"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </div>
          </div>
          {(ruleChecks.length > 0 || locked) && (
            <ul className="m-0 grid list-none gap-1 p-0 text-[13px]" aria-label="Trade rules" data-testid="trade-rules">
              {locked && (
                <li className="text-down">
                  <b className="font-medium">Blocked.</b> {locked}
                </li>
              )}
              {ruleChecks.map((c) => (
                <li key={c.id} className={c.ok ? "text-up" : "text-down"}>
                  <b className="font-medium">
                    {c.ok ? "Pass" : "Fails"} · {c.label}:
                  </b>{" "}
                  <span className="text-foreground">
                    {c.value}. Rule: {c.rule.charAt(0).toLowerCase() + c.rule.slice(1)}.
                  </span>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p className="text-down m-0 text-sm" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" disabled={price === null || Boolean(locked) || ruleChecks.some((c) => !c.ok)}>
            {side === 1 ? "Buy" : "Sell"} XAUUSD
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
