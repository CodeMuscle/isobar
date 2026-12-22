"use client";

import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { Seg } from "@/components/shell/page";
import { useDesk } from "@/hooks/use-desk";
import { runnerStore } from "@/hooks/use-runner";
import type { ClosedTrade } from "@/lib/desk";
import { formatNumber, signed } from "@/lib/format";
import { isRunnerTrade } from "@/lib/runner";
import { cn } from "@/lib/utils";

export type Scope = "all" | "runner";
export type Period = "30" | "90" | "all";
const SCOPES: { id: Scope; label: string }[] = [
  { id: "all", label: "All paper trades" },
  { id: "runner", label: "Strategy runner" },
];
const PERIODS: { id: Period; label: string }[] = [
  { id: "30", label: "30 days" },
  { id: "90", label: "90 days" },
  { id: "all", label: "All time" },
];

export const money = (v: number, d = 0) => signed(v, d, "$");
export const plain = (v: number, d = 0) => `$${formatNumber(Math.abs(v), d)}`;
export const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-muted-foreground");
export const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "—");

/** Closed gold paper trades for the chosen scope and period, plus the filter controls. */
export function useTradeSet(now: number) {
  const { desk, ready } = useDesk();
  const [runner] = runnerStore.use();
  const [scope, setScope] = useState<Scope>("all");
  const [period, setPeriod] = useState<Period>("all");
  const trades = useMemo(() => {
    const from = period === "all" ? 0 : now - Number(period) * 864e5;
    return desk.closed.filter(
      (t) =>
        t.symbol === "XAUUSD" &&
        t.closedAt >= from &&
        (scope === "all" || (isRunnerTrade(t) && runner.startDay > 0 && t.closedAt >= runner.startDay)),
    );
  }, [desk.closed, scope, period, now, runner.startDay]);
  const controls = (
    <>
      <Seg label="Trades" value={scope} onChange={setScope} options={SCOPES} />
      <Seg label="Period" value={period} onChange={setPeriod} options={PERIODS} />
    </>
  );
  return { trades, ready, controls, scope, period, open: desk.open };
}

/** A horizontal bar from a centre line: right and green for gains, left and red for losses. */
export function SignedBar({ value, max, className }: { value: number; max: number; className?: string }) {
  const w = max > 0 ? Math.min(50, (Math.abs(value) / max) * 50) : 0;
  return (
    <div className={cn("bg-muted relative h-2.5 min-w-0 flex-1 rounded-full", className)} aria-hidden="true">
      <div className="bg-border absolute inset-y-0 left-1/2 w-px" />
      <div
        className={cn("absolute inset-y-0 rounded-full", value >= 0 ? "bg-up left-1/2" : "bg-down right-1/2")}
        style={{ width: `${w}%` }}
      />
    </div>
  );
}

/** A small "too few trades" note shown when a page has little to go on. */
export function SampleNote({ n, min = 20, children }: { n: number; min?: number; children?: ReactNode }) {
  if (n >= min) return null;
  return (
    <p className="border-amber/40 bg-amber/8 m-0 rounded-lg border px-3 py-2 text-[13px]">
      {n === 0 ? "No closed trades in this range yet." : `Only ${n} closed trade${n === 1 ? "" : "s"} in this range.`}{" "}
      {children ?? "Read these numbers as a first look, not a verdict: they settle down after a few dozen trades."}
    </p>
  );
}

/** A label and value in a compact tile. */
export function Tile({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("bg-card min-w-0 rounded-xl border p-3.5", className)}>
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="num mt-1 text-[19px] leading-tight font-semibold break-words">{value}</div>
      {sub && <div className="text-muted-foreground mt-0.5 truncate text-xs">{sub}</div>}
    </div>
  );
}

/** Simple vertical bars, labelled under each bar; values may be negative. */
export function Bars({
  items,
  label,
  height = 140,
}: {
  items: { key: string; label: string; value: number; title?: string }[];
  label: string;
  height?: number;
}) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  const hasNeg = items.some((i) => i.value < 0);
  const half = hasNeg ? height / 2 : height;
  return (
    <div role="img" aria-label={label} className="min-w-0 overflow-x-auto">
      <div className="flex min-w-max items-stretch gap-1" style={{ height: height + 22 }}>
        {items.map((i) => {
          const h = Math.max(2, (Math.abs(i.value) / max) * (half - 4));
          return (
            <div key={i.key} className="flex w-7 flex-none flex-col items-center" title={i.title}>
              <div className="relative w-full" style={{ height }}>
                <div
                  className={cn("absolute inset-x-1 rounded-sm", i.value >= 0 ? "bg-up/80" : "bg-down/80")}
                  style={i.value >= 0 ? { bottom: hasNeg ? half : 0, height: h } : { top: half, height: h }}
                />
                {hasNeg && <div className="bg-border absolute inset-x-0 h-px" style={{ top: half }} />}
              </div>
              <div className="text-muted-foreground mt-1 text-[10px] whitespace-nowrap">{i.label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export type { ClosedTrade };
