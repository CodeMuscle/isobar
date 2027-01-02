"use client";

import { useState } from "react";
import { CandleChart } from "@/components/dashboard/candle-chart";
import { LiveTrades, MoveConfirm, useChartTrades } from "@/components/trades/chart-trades";
import {
  Chip,
  Empty,
  ErrorNote,
  Field,
  inputCls,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Seg,
} from "@/components/shell/page";
import { useMarketStream } from "@/hooks/market-stream";
import { useHistory } from "@/hooks/use-history";
import { armedStore, type ArmedOrder } from "@/hooks/use-insights";
import { useNow } from "@/hooks/use-now";
import { PAPER_LOTS } from "@/lib/sequence";
import { formatNumber } from "@/lib/format";
import type { Level } from "@/lib/strategies/types";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const wallClock = () => Date.now();
const STATUS: Record<ArmedOrder["status"], { label: string; tone: "blue" | "up" | "muted" | "down" }> = {
  armed: { label: "Armed", tone: "blue" },
  filled: { label: "Filled", tone: "up" },
  cancelled: { label: "Cancelled", tone: "muted" },
  refused: { label: "Not executed", tone: "down" },
};

/** Validates a drawn order; null when it is sound. */
export function orderProblem(side: 1 | -1, entry: number, stop: number, target: number): string | null {
  if (![entry, stop, target].every((v) => Number.isFinite(v) && v > 0)) return "Enter an entry, a stop and a target.";
  if (side > 0 && !(stop < entry && target > entry))
    return "For a buy, the stop goes below the entry and the target above.";
  if (side < 0 && !(stop > entry && target < entry))
    return "For a sell, the stop goes above the entry and the target below.";
  return null;
}

export function ChartDesk() {
  const now = useNow();
  const hist = useHistory("XAUUSD", "5m");
  const ct = useChartTrades("XAUUSD");
  const { instruments } = useMarketStream();
  const price = instruments.XAUUSD?.price ?? null;
  const [armed] = armedStore.use();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const s: 1 | -1 = side === "buy" ? 1 : -1;
  const e = Number(entry);
  const st = Number(stop);
  const tg = Number(target);
  const live = armed.items.filter((o) => o.status === "armed");

  const levels: Level[] = [
    ...live.flatMap<Level>((o) => [
      {
        price: o.entry,
        label: `${o.side > 0 ? "Buy" : "Sell"} ${o.when === "above" ? "above" : "below"}`,
        tone: "info",
      },
      { price: o.stop, label: "Stop", tone: "down", dashed: true },
      { price: o.target, label: "Target", tone: "up", dashed: true },
    ]),
    ...(e > 0 ? [{ price: e, label: "Draft entry", tone: "amber" as const, dashed: true }] : []),
    ...(st > 0 ? [{ price: st, label: "Draft stop", tone: "muted" as const, dashed: true }] : []),
    ...(tg > 0 ? [{ price: tg, label: "Draft target", tone: "muted" as const, dashed: true }] : []),
  ];

  const fill = (dist: number) => {
    if (price === null) return;
    const en = s > 0 ? price + dist : price - dist;
    setEntry(en.toFixed(2));
    setStop((s > 0 ? en - 8 : en + 8).toFixed(2));
    setTarget((s > 0 ? en + 16 : en - 16).toFixed(2));
  };

  const arm = () => {
    const p = orderProblem(s, e, st, tg);
    if (p) return setError(p);
    if (price === null) return setError("No live gold price yet: wait for the feed before arming.");
    setError(null);
    const t = wallClock();
    armedStore.set((x) => ({
      items: [
        {
          id: `ad${t.toString(36)}`,
          side: s,
          entry: e,
          stop: st,
          target: tg,
          // A line above the price is a breakout for a buy and a pullback for a sell, and the other way round.
          when: e >= price ? "above" : "below",
          createdAt: t,
          status: "armed",
        } satisfies ArmedOrder,
        ...x.items,
      ].slice(0, 100),
    }));
    setEntry("");
    setStop("");
    setTarget("");
  };
  const cancel = (id: string) =>
    armedStore.set((x) => ({
      items: x.items.map((o) =>
        o.id === id && o.status === "armed" ? { ...o, status: "cancelled", doneAt: wallClock() } : o,
      ),
    }));

  const risk = e > 0 && st > 0 ? Math.abs(e - st) : 0;
  const reward = e > 0 && tg > 0 ? Math.abs(tg - e) : 0;

  return (
    <Page>
      <PageHeader
        title="Chart desk"
        subtitle="Draw an entry, stop and target on gold, and let a 5M close fire it"
        chip={live.length ? <Chip tone="blue">{live.length} armed</Chip> : undefined}
      />
      <PaperNotice>
        Paper only, {PAPER_LOTS} lots, through the same checks as any paper order (risk guard, trade rules, a live
        price). An armed line fires on the first 5M candle that closes at or beyond it, and only while Isobar is open in
        a tab. Nothing is sent to a broker.
      </PaperNotice>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,320px)] gap-6 @max-[1000px]:grid-cols-1">
        <Panel
          title="Gold · 5M"
          right={price !== null ? <span className="num text-[13px]">{formatNumber(price, 2)}</span> : undefined}
        >
          {hist.candles.length ? (
            <CandleChart
              candles={hist.candles}
              decimals={2}
              seriesKey="chart-desk"
              onHover={() => {}}
              dimmed={false}
              levels={levels}
              heightClass="h-[440px] @max-[640px]:h-[300px]"
              label="Gold 5-minute chart with open trades, armed and draft order lines"
              trades={ct}
              alertSymbol="XAUUSD"
            />
          ) : (
            <Empty>Waiting for 5M gold bars…</Empty>
          )}
          <MoveConfirm ct={ct} />
        </Panel>

        <div className="grid content-start gap-6">
          <LiveTrades ct={ct} />
          <Panel title="New order">
            <div className="grid gap-3">
              <Seg
                label="Side"
                value={side}
                onChange={setSide}
                options={[
                  { id: "buy", label: "Buy" },
                  { id: "sell", label: "Sell" },
                ]}
              />
              <div className="flex flex-wrap gap-2">
                {[2, 5, 10].map((d) => (
                  <button
                    key={d}
                    type="button"
                    disabled={price === null}
                    className="hover:bg-accent min-h-10 rounded-lg border px-3 text-[13px] disabled:opacity-50"
                    onClick={() => fill(d)}
                  >
                    ${d} {side === "buy" ? "above" : "below"}
                  </button>
                ))}
              </div>
              <Field label="Entry line">
                <input
                  className={inputCls}
                  inputMode="decimal"
                  value={entry}
                  onChange={(x) => setEntry(x.target.value)}
                  placeholder={price !== null ? formatNumber(price, 2) : ""}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Stop">
                  <input
                    className={inputCls}
                    inputMode="decimal"
                    value={stop}
                    onChange={(x) => setStop(x.target.value)}
                  />
                </Field>
                <Field label="Target">
                  <input
                    className={inputCls}
                    inputMode="decimal"
                    value={target}
                    onChange={(x) => setTarget(x.target.value)}
                  />
                </Field>
              </div>
              {risk > 0 && reward > 0 && (
                <div className="text-muted-foreground text-[13px]">
                  Risk ${formatNumber(risk, 2)} · reward ${formatNumber(reward, 2)} · {(reward / risk).toFixed(2)} to 1
                  {price !== null &&
                    e > 0 &&
                    ` · fires on a 5M close ${e >= price ? "at or above" : "at or below"} ${formatNumber(e, 2)}`}
                </div>
              )}
              {error && <ErrorNote>{error}</ErrorNote>}
              <button
                type="button"
                className="bg-primary text-primary-foreground min-h-11 rounded-lg px-4 text-sm font-medium"
                onClick={arm}
              >
                Arm {side} line
              </button>
            </div>
          </Panel>

          <Panel title="Orders">
            {armed.items.length === 0 ? (
              <Empty>No orders yet.</Empty>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0 text-[13px]" data-testid="armed-list">
                {armed.items.slice(0, 20).map((o) => (
                  <li key={o.id} className="rounded-lg border p-2.5">
                    <div className="flex items-center gap-2">
                      <span className={cn("font-medium", o.side > 0 ? "text-up" : "text-down")}>
                        {o.side > 0 ? "Buy" : "Sell"}
                      </span>
                      <span className="num min-w-0 flex-1 truncate">
                        {o.when} {formatNumber(o.entry, 2)}
                      </span>
                      <Chip tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Chip>
                    </div>
                    <div className="text-muted-foreground num mt-1 text-xs">
                      stop {formatNumber(o.stop, 2)} · target {formatNumber(o.target, 2)} ·{" "}
                      {now ? `${formatIstDay(o.createdAt)} ${formatIstTime(o.createdAt)}` : ""}
                    </div>
                    {o.note && <div className="text-muted-foreground mt-1 text-xs">{o.note}</div>}
                    {o.status === "armed" && (
                      <button
                        type="button"
                        className="hover:bg-accent mt-2 min-h-9 rounded-lg border px-3 text-xs"
                        onClick={() => cancel(o.id)}
                      >
                        Cancel
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Note>Filled orders appear in Open positions as strategy &ldquo;Chart desk&rdquo;.</Note>
          </Panel>
        </div>
      </div>
    </Page>
  );
}
