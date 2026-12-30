"use client";

import { useMemo, useState } from "react";
import { CandleChart, type ChartMarker } from "@/components/dashboard/candle-chart";
import { StatusChip } from "@/components/dashboard/status-chip";
import { Chip, ErrorNote, Loading, Note, Panel, Seg } from "@/components/shell/page";
import { useHistory } from "@/hooks/use-history";
import { useDailyTrend, usePrevDay } from "@/hooks/use-prev-day";
import type { ClosedTrade } from "@/lib/desk";
import { formatNumber } from "@/lib/format";
import { runStrategies, type Level } from "@/lib/strategies";
import { ENTRY_TF } from "@/lib/strategies/gold-setups";
import { OverlayToggles } from "@/components/shell/overlay-toggles";
import { useOverlays } from "@/hooks/use-overlays";
import { GROUP_COLOR, groupsIn, levelGroup, type OverlayGroup } from "@/lib/chart-overlays";
import { formatIstDay, formatIstTime } from "@/lib/time";

type ChartTf = "5m" | "15m" | "1h" | "4h" | "1d";
const TFS: readonly { id: ChartTf; label: string }[] = [
  { id: "5m", label: "5M" },
  { id: "15m", label: "15M" },
  { id: "1h", label: "1H" },
  { id: "4h", label: "4H" },
  { id: "1d", label: "1D" },
];
const SEC: Record<ChartTf, number> = { "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };

/**
 * Gold candles with one strategy's closed paper trades on them, and its live setup when the scanner
 * has one on this timeframe. The timeframe tabs sit on the chart itself.
 */
export function StrategyChart({ strategy, trades }: { strategy: string; trades: ClosedTrade[] }) {
  const [picked, setPicked] = useState<{ strategy: string; tf: ChartTf } | null>(null);
  const tf: ChartTf = picked?.strategy === strategy ? picked.tf : (ENTRY_TF[strategy] ?? "15m");
  const h = useHistory("XAUUSD", tf);
  const prevDay = usePrevDay();
  const dailyTrend = useDailyTrend();
  const c = h.candles;
  const gold = useMemo(() => trades.filter((t) => t.symbol === "XAUUSD"), [trades]);

  // Each entry and exit sits on the bar it happened in; older trades fall off the left edge.
  const { markers, shown } = useMemo(() => {
    const out: ChartMarker[] = [];
    let n = 0;
    if (!c.length) return { markers: out, shown: 0 };
    const first = c[0].time;
    const barOf = (ms: number) => {
      const t = Math.floor(ms / 1000);
      if (t < first) return null;
      let lo = 0;
      let hi = c.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (c[mid].time <= t) lo = mid;
        else hi = mid - 1;
      }
      return t - c[lo].time < SEC[tf] * 2 ? c[lo].time : null;
    };
    for (const t of gold) {
      const a = barOf(t.openedAt);
      const b = barOf(t.closedAt);
      if (a === null && b === null) continue;
      n++;
      if (a !== null) out.push({ time: a, side: t.side === 1 ? "buy" : "sell", text: t.side === 1 ? "Buy" : "Sell" });
      if (b !== null)
        out.push({
          time: b,
          side: "exit",
          text: `${t.pnl >= 0 ? "+" : "−"}$${formatNumber(Math.abs(t.pnl), 0)}`,
          win: t.pnl >= 0,
        });
    }
    return { markers: out, shown: n };
  }, [c, gold, tf]);

  // The strategy's live setup, when the scanner reads this timeframe (4H is display only).
  const setup = useMemo(() => {
    if (tf === "4h" || tf === "1d" || c.length < 60) return null;
    return (
      runStrategies({ candles: c, tf, decimals: 2, prevDay, dailyTrend }).setups.find((s) => s.strategy === strategy) ??
      null
    );
  }, [c, tf, prevDay, dailyTrend, strategy]);
  const levels: Level[] = setup
    ? [
        ...(setup.entry !== null ? [{ price: setup.entry, label: "Entry", tone: "info" as const }] : []),
        ...(setup.stop !== null ? [{ price: setup.stop, label: "Stop", tone: "down" as const, dashed: true }] : []),
        ...(setup.target !== null ? [{ price: setup.target, label: "Target", tone: "up" as const, dashed: true }] : []),
      ]
    : [];

  const overlays = useOverlays();
  const groups = groupsIn(
    levels.map((l) => l.label),
    ["setup", "trades"],
  );
  const shownLevels = levels.filter((l) => overlays.isOn(levelGroup(l.label)));

  return (
    <Panel
      id="strategy-chart"
      title={`${strategy} · XAUUSD`}
      right={<StatusChip state={h.state} label={h.state === "live" ? h.source : undefined} />}
    >
      <div className="relative" data-testid="strategy-chart">
        {/* Timeframe tabs sit on the chart itself, over its top-left corner. */}
        <div className="bg-card/85 absolute top-2 left-2 z-10 rounded-lg backdrop-blur-sm">
          <Seg label="Chart timeframe" value={tf} onChange={(v) => setPicked({ strategy, tf: v })} options={TFS} />
        </div>
        {!c.length ? (
          <div className="grid h-[420px] place-items-center @max-[640px]:h-[300px]">
            {h.error ? (
              <ErrorNote>Gold candles aren&apos;t available: {h.error}</ErrorNote>
            ) : (
              <Loading label="Loading gold candles…" rows={4} className="w-full max-w-md px-4" />
            )}
          </div>
        ) : (
          <CandleChart
            candles={c}
            decimals={2}
            seriesKey={`XAUUSD:${tf}`}
            onHover={() => {}}
            dimmed={false}
            levels={shownLevels}
            markers={overlays.isOn("trades") ? markers : []}
            heightClass="h-[420px] @max-[640px]:h-[300px]"
            label={`Gold ${tf} chart with ${strategy} trades`}
          />
        )}
      </div>
      {c.length > 0 && (
        <>
          <OverlayToggles
            className="mt-3"
            items={groups.map((g) => ({
              id: g.id,
              label: g.id === "trades" ? "Paper trades" : g.label,
              on: overlays.isOn(g.id),
              count: g.id === "trades" ? markers.length : g.count,
              color: GROUP_COLOR[g.id],
            }))}
            onToggle={(id) => overlays.toggle(id as OverlayGroup)}
            onAll={(on) =>
              overlays.setAll(
                groups.map((g) => g.id),
                on,
              )
            }
          />
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
            {setup ? (
              <>
                <Chip tone={setup.status === "active" ? (setup.direction === "long" ? "up" : "down") : undefined}>
                  {setup.status === "active" ? (setup.direction === "long" ? "Buy setup" : "Sell setup") : "Forming"}
                </Chip>
                <span>{setup.reason}</span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {tf === "4h" || tf === "1d"
                  ? "The scanner reads setups on 5M, 15M and 1H. 4H and 1D show the trades only."
                  : `No ${strategy} setup on the ${TFS.find((x) => x.id === tf)?.label} chart right now.`}
              </span>
            )}
          </div>
          <Note>
            {gold.length
              ? `${shown} of ${gold.length} paper trade${gold.length === 1 ? "" : "s"} fall inside these candles (arrows are entries, dots are exits with their P/L). Times are IST.${
                  gold.length > shown ? " Switch to a higher timeframe to see older trades." : ""
                }`
              : `No closed paper trades for ${strategy} yet. Its entries and exits will appear here.`}
            {c.length
              ? ` Candles to ${formatIstDay(c[c.length - 1].time * 1000)}, ${formatIstTime(c[c.length - 1].time * 1000)}.`
              : ""}
          </Note>
        </>
      )}
    </Panel>
  );
}
