"use client";

import { useState } from "react";
import { XIcon, PlusIcon } from "lucide-react";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMarketStream } from "@/hooks/market-stream";
import { useDesk } from "@/hooks/use-desk";
import { useNow } from "@/hooks/use-now";
import { bookedToday, pnl, progress, validateLevels } from "@/lib/desk";
import { formatNumber, signed } from "@/lib/format";
import { effectiveState, isUsable } from "@/lib/freshness";
import { INSTRUMENTS, instrumentMeta, isInstrumentId } from "@/lib/instruments";
import { nextHighImpact } from "@/lib/outcomes";
import type { CalendarEvent, InstrumentId } from "@/lib/types";
import { cn } from "@/lib/utils";

const money = (v: number) => signed(v, 2, "$");

export function PaperDesk({ events }: { events: CalendarEvent[] }) {
  const { desk, ready, openPosition, closePosition } = useDesk();
  const { instruments, connected, clockSkewMs } = useMarketStream();
  const now = useNow();

  const live = (id: InstrumentId) => {
    const s = instruments[id];
    const st = effectiveState(s, connected, now + clockSkewMs);
    return isUsable(st) && s?.price != null ? s.price : null;
  };

  const rows = desk.open.map((p) => {
    const meta = instrumentMeta(p.symbol);
    const price = live(p.symbol);
    const pl = price === null ? null : pnl(p, price, meta.lotMultiplier);
    return {
      p,
      meta,
      price,
      pl,
      prog: price === null ? null : progress(p, price),
    };
  });
  const floating = rows.reduce((a, r) => a + (r.pl ?? 0), 0);
  const missing = rows.filter((r) => r.pl === null).length;
  const booked = now ? bookedToday(desk.closed, now) : 0;
  const total = booked + floating;

  const note = deskNote(rows, events, now);

  return (
    <Card aria-label="Paper desk" data-testid="paper-desk">
      <div className="flex items-center justify-between gap-2.5">
        <CardTitle>Paper desk today</CardTitle>
        <div className="flex items-center gap-2">
          <Badge variant={desk.open.length ? "up" : "default"}>{desk.open.length} open</Badge>
          <NewTrade live={live} onOpen={openPosition} />
        </div>
      </div>
      <div
        className={cn(
          "num mt-2.5 mb-0.5 text-[34px] leading-[1.1] font-medium",
          missing ? "text-muted-foreground" : total >= 0 ? "text-up" : "text-down",
        )}
      >
        {ready ? money(total) : "—"}
      </div>
      <div className="text-muted-foreground text-xs">
        booked <b className={cn("num", booked >= 0 ? "text-up" : "text-down")}>{money(booked)}</b> · floating{" "}
        <b className={cn("num", missing ? "" : floating >= 0 ? "text-up" : "text-down")}>
          {missing ? `${money(floating)} + ${missing} without live price` : money(floating)}
        </b>
      </div>

      {rows.map(({ p, meta, price, pl, prog }) => (
        <div key={p.id} className="mt-2.5 border-t pt-2.5" data-testid="position">
          <div className="flex items-center justify-between gap-2.5">
            <span>
              <b>{p.symbol}</b> <Badge variant={p.side > 0 ? "up" : "down"}>{p.side > 0 ? "Long" : "Short"}</Badge>
            </span>
            <span className="flex items-center gap-1.5">
              <b className={cn("num", pl === null ? "text-muted-foreground" : pl >= 0 ? "text-up" : "text-down")}>
                {pl === null ? "No live price" : money(pl)}
              </b>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                disabled={price === null}
                title={
                  price === null ? "Needs a live price to close" : `Close at ${formatNumber(price, meta.decimals)}`
                }
                aria-label={`Close ${p.symbol} position`}
                onClick={() => price !== null && pl !== null && closePosition(p.id, price, pl)}
              >
                <XIcon />
              </Button>
            </span>
          </div>
          <div className="num text-muted-foreground text-xs">
            {p.lots} lot · in {formatNumber(p.entry, meta.decimals)}
            {p.stop !== null && ` · stop ${formatNumber(p.stop, meta.decimals)}`}
            {p.target !== null && ` · target ${formatNumber(p.target, meta.decimals)}`}
          </div>
          {prog !== null && (
            <div className="bg-muted relative mt-2 h-1 rounded-[3px]" title="Distance from stop to target">
              <i
                className={cn("absolute inset-y-0 left-0 rounded-[3px]", (pl ?? 0) >= 0 ? "bg-up" : "bg-down")}
                style={{ width: `${prog}%` }}
              />
            </div>
          )}
        </div>
      ))}
      {ready && rows.length === 0 && (
        <p className="text-muted-foreground mt-3 mb-0 text-[13px]">
          No open paper trades. Use + to open one at the live price.
        </p>
      )}

      {note && (
        <div className="mt-3 flex items-start gap-2.5 text-[13px] text-[#c5c9cf]">
          <span className="bg-primary/12 text-primary mt-0.5 flex-none rounded-[5px] px-1.5 py-px text-[10px] font-semibold">
            NOTE
          </span>
          <span>{note}</span>
        </div>
      )}
      <a
        className="text-primary mt-3 inline-block text-[13px] no-underline hover:underline"
        href="https://claude.ai/artifact/GbaQBxUbBj8cFPKm2ihSBj"
      >
        Open the full trading dashboard ›
      </a>
    </Card>
  );
}

/** Rule-based reminder (not AI, not advice): flags imminent high-impact news or a trade past halfway. */
function deskNote(
  rows: {
    p: { symbol: string; side: number };
    prog: number | null;
    pl: number | null;
  }[],
  events: CalendarEvent[],
  now: number,
): string | null {
  if (!now || rows.length === 0) return null;
  const next = nextHighImpact(events, now);
  if (next) {
    const hrs = (next.event.time - now) / 36e5;
    if (hrs <= 24) {
      const when = hrs < 1 ? `in ${Math.max(1, Math.round(hrs * 60))} minutes` : `in about ${Math.round(hrs)} hours`;
      return `${next.event.currency} ${next.event.title} lands ${when}. Consider tightening stops or trimming before it.`;
    }
  }
  const far = rows.find((r) => r.prog !== null && r.prog >= 50 && (r.pl ?? 0) > 0);
  if (far)
    return `The ${far.p.symbol} ${far.p.side > 0 ? "long" : "short"} is past halfway to target. Moving its stop to entry would make it risk-free.`;
  return null;
}

function NewTrade({
  live,
  onOpen,
}: {
  live: (id: InstrumentId) => number | null;
  onOpen: ReturnType<typeof useDesk>["openPosition"];
}) {
  const [open, setOpen] = useState(false);
  const [sym, setSym] = useState<InstrumentId>("XAUUSD");
  const [side, setSide] = useState<1 | -1>(1);
  const [lots, setLots] = useState("0.1");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const price = live(sym);
  const meta = instrumentMeta(sym);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (price === null) return setError("No live price for this symbol right now.");
    const l = Number(lots);
    if (!(l > 0)) return setError("Lots must be above zero.");
    const s = stop ? Number(stop) : null;
    const t = target ? Number(target) : null;
    if ((s !== null && !(s > 0)) || (t !== null && !(t > 0)))
      return setError("Stop and target must be positive prices.");
    const err = validateLevels(side, price, s, t);
    if (err) return setError(err);
    onOpen({ symbol: sym, side, lots: l, entry: price, stop: s, target: t });
    setOpen(false);
    setStop("");
    setTarget("");
    setError(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), setError(null))}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="icon" className="size-7" aria-label="New paper trade">
          <PlusIcon />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New paper trade</DialogTitle>
          <DialogDescription>Fills at the current live price. Stored only in this browser.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-3">
          <Tabs value={sym} onValueChange={(v) => isInstrumentId(v) && setSym(v)}>
            <TabsList className="w-full">
              {INSTRUMENTS.map((i) => (
                <TabsTrigger key={i.id} value={i.id} className="flex-1 px-1 text-xs">
                  {i.id}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Live price</span>
            <b className="num">{price === null ? "Unavailable" : formatNumber(price, meta.decimals)}</b>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={side === 1 ? "up" : "secondary"} onClick={() => setSide(1)}>
              Long
            </Button>
            <Button type="button" variant={side === -1 ? "down" : "secondary"} onClick={() => setSide(-1)}>
              Short
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="lots">Lots ({meta.lotLabel})</Label>
              <Input id="lots" inputMode="decimal" value={lots} onChange={(e) => setLots(e.target.value)} />
            </div>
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
          {error && (
            <p className="text-down m-0 text-sm" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" disabled={price === null}>
            {side === 1 ? "Buy" : "Sell"} {sym}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
