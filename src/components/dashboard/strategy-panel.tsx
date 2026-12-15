"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatNumber } from "@/lib/format";
import type { Context, Setup } from "@/lib/strategies";
import type { Family } from "@/lib/strategies/types";
import { formatIstTime } from "@/lib/time";
import type { InstrumentId, Timeframe } from "@/lib/types";
import { cn } from "@/lib/utils";

const GROUPS: { id: string; label: string; families: Family[] | null }[] = [
  { id: "all", label: "All", families: null },
  { id: "crt", label: "CRT", families: ["CRT"] },
  { id: "ict", label: "ICT", families: ["ICT"] },
  { id: "smc", label: "SMC", families: ["SMC"] },
  { id: "trend", label: "Trend & momentum", families: ["Trend", "Momentum"] },
  { id: "other", label: "Breakout & reversal", families: ["Breakout", "Reversal"] },
];

const TREND: Record<Context["trend"], { label: string; cls: string }> = {
  up: { label: "▲ Bullish", cls: "text-up" },
  down: { label: "▼ Bearish", cls: "text-down" },
  range: { label: "Ranging", cls: "text-muted-foreground" },
};

interface Props {
  sym: InstrumentId;
  tf: Timeframe;
  decimals: number;
  setups: Setup[];
  context: Context;
  /** The chart's candles are current enough to read setups from. */
  usable: boolean;
  enoughData: boolean;
  showLevels: boolean;
  onShowLevels: (v: boolean) => void;
}

export function StrategyPanel({
  sym,
  tf,
  decimals,
  setups,
  context,
  usable,
  enoughData,
  showLevels,
  onShowLevels,
}: Props) {
  const [group, setGroup] = useState("all");
  const g = GROUPS.find((x) => x.id === group)!;
  const shown = setups.filter((s) => !g.families || g.families.includes(s.family));
  const active = setups.filter((s) => s.status === "active").length;
  const px = (v: number | null) => (v === null ? "—" : formatNumber(v, decimals));

  return (
    <Card aria-label="Strategy scanner" data-testid="strategies" className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <CardTitle>
          Strategy scanner · {sym} {tf}
        </CardTitle>
        <div className="flex items-center gap-2">
          {enoughData && (
            <Badge variant={active ? "up" : "default"}>
              {active} active · {setups.length - active} watching
            </Badge>
          )}
          <Button
            size="sm"
            variant="outline"
            aria-pressed={showLevels}
            onClick={() => onShowLevels(!showLevels)}
            className="h-7 text-xs"
          >
            {showLevels ? "Hide levels on chart" : "Show levels on chart"}
          </Button>
        </div>
      </div>

      <dl className="num m-0 mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs @min-[640px]:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Structure {tf}</dt>
          <dd className={cn("m-0 font-medium", TREND[context.trend].cls)}>{TREND[context.trend].label}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Structure {context.crtTimeframe}</dt>
          <dd className={cn("m-0 font-medium", TREND[context.htfTrend].cls)}>{TREND[context.htfTrend].label}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">vs NY midnight open</dt>
          <dd className="m-0 font-medium">
            {context.dailyBias === null
              ? "—"
              : `${context.dailyBias === "premium" ? "Premium" : "Discount"} (${px(context.midnightOpen)})`}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Kill zone</dt>
          <dd className="m-0 font-medium">
            {context.silverBullet ? (
              <span className="text-amber">{context.silverBullet.name}</span>
            ) : context.killZone ? (
              <span className="text-up">{context.killZone}</span>
            ) : context.nextKillZone ? (
              <span className="text-muted-foreground">
                Next: {context.nextKillZone.name.replace(" kill zone", "")} {formatIstTime(context.nextKillZone.start)}
              </span>
            ) : (
              "—"
            )}
          </dd>
        </div>
      </dl>

      <Tabs value={group} onValueChange={setGroup} className="mt-3">
        <TabsList aria-label="Strategy family" className="flex-wrap">
          {GROUPS.map((x) => (
            <TabsTrigger key={x.id} value={x.id}>
              {x.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <ul className={cn("m-0 mt-2 list-none p-0 transition-opacity", !usable && "opacity-45")}>
        {shown.map((s) => (
          <li key={s.id} className="border-border border-b py-3 last:border-b-0" data-testid="setup">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={s.direction === "long" ? "up" : "down"}>
                {s.direction === "long" ? "Long" : "Short"}
              </Badge>
              <b className="text-[13.5px] font-medium">{s.strategy}</b>
              <Badge variant={s.status === "active" ? "info" : "default"}>
                {s.status === "active" ? "Active" : "Watch"}
              </Badge>
              <span className="text-muted-foreground text-[11px]">{s.family}</span>
              <span className="num text-muted-foreground ml-auto text-[11px]">{formatIstTime(s.time * 1000)} IST</span>
            </div>
            <div className="num mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <span>
                <span className="text-muted-foreground">Entry</span> {px(s.entry)}
              </span>
              <span>
                <span className="text-muted-foreground">Stop</span> <span className="text-down">{px(s.stop)}</span>
              </span>
              <span>
                <span className="text-muted-foreground">Target</span> <span className="text-up">{px(s.target)}</span>
              </span>
              <span>
                <span className="text-muted-foreground">R:R</span> {s.rr === null ? "—" : `1:${s.rr.toFixed(1)}`}
              </span>
            </div>
            <p className="text-muted-foreground m-0 mt-1.5 text-[12.5px] leading-snug">{s.reason}</p>
            {s.confirmations.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {s.confirmations.map((c) => (
                  <Badge key={c} className="font-normal">
                    ✓ {c}
                  </Badge>
                ))}
              </div>
            )}
          </li>
        ))}
        {shown.length === 0 && (
          <li className="text-muted-foreground py-6 text-center text-sm">
            {!enoughData
              ? "Waiting for enough candles to read setups."
              : `No ${g.id === "all" ? "" : `${g.label} `}setups on ${sym} ${tf} right now.`}
          </li>
        )}
      </ul>
      <p className="text-muted-foreground m-0 mt-2 text-[11px] leading-snug">
        Read from the chart&apos;s candles as they update. These are pattern detections, not trade advice: backtest and
        forward-test a strategy before risking money on it.
      </p>
    </Card>
  );
}
