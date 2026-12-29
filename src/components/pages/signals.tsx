"use client";

import { useMemo, useState } from "react";
import { z } from "zod";
import {
  Chip,
  Empty,
  ErrorNote,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  Seg,
  Stat,
  StatGrid,
} from "@/components/shell/page";
import { StatusChip } from "@/components/dashboard/status-chip";
import { useAccount } from "@/hooks/use-account";
import { useHistory, useLive } from "@/hooks/use-history";
import { useDailyTrend, usePrevDay } from "@/hooks/use-prev-day";
import { localStore } from "@/hooks/use-local";
import { executeOpen } from "@/hooks/use-trading";
import { PAPER_LOTS } from "@/lib/sequence";
import { confirmations, type Check } from "@/lib/confirm";
import { formatNumber, signed } from "@/lib/format";
import { runStrategies, type Setup } from "@/lib/strategies";
import { formatIstDay, formatIstTime, splitDuration } from "@/lib/time";
import type { Candle, Timeframe } from "@/lib/types";
import { cn } from "@/lib/utils";

const TFS = [
  { tf: "5m", sec: 300, bars: 6, label: "5m" },
  { tf: "15m", sec: 900, bars: 8, label: "15m" },
  { tf: "1h", sec: 3600, bars: 6, label: "1H" },
] as const;

const decisionsStore = localStore(
  "isobar.signals.v1",
  z.record(z.string(), z.object({ d: z.enum(["accept", "reject"]), at: z.number(), traded: z.boolean().optional() })),
  {},
);

interface Row {
  s: Setup;
  tf: Timeframe;
  label: string;
  until: number;
  validBars: number;
  checks: Check[];
}

/** The candles as of the latest bar's open: the same array until a new bar starts. */
function useBarClose(c: Candle[]): Candle[] {
  const key = c.length ? `${c.length}:${c[c.length - 1].time}` : "";
  const [held, setHeld] = useState({ key, c });
  if (held.key !== key) {
    setHeld({ key, c });
    return c;
  }
  return held.c;
}

const f2 = (v: number) => formatNumber(v, 2);
const left = (ms: number) => {
  const d = splitDuration(Math.max(0, ms));
  return d.days ? `${d.days}d ${d.hours}h` : d.hours ? `${d.hours}h ${d.minutes}m` : `${d.minutes}m ${d.seconds}s`;
};

export function Signals() {
  const live = useLive("XAUUSD");
  const { settings, now } = useAccount();
  const m5 = useHistory("XAUUSD", "5m");
  const m15 = useHistory("XAUUSD", "15m");
  const h1 = useHistory("XAUUSD", "1h");
  const prevDay = usePrevDay();
  const dailyTrend = useDailyTrend();
  const [decisions, setDecisions] = decisionsStore.use();
  const [side, setSide] = useState<"all" | "long" | "short">("all");
  const [show, setShow] = useState<"active" | "open" | "all">("active");
  const [msg, setMsg] = useState<string | null>(null);

  // Re-scan when a bar opens, not on every tick.
  const c5 = useBarClose(m5.candles);
  const c15 = useBarClose(m15.candles);
  const c1 = useBarClose(h1.candles);
  const rows = useMemo(() => {
    const by = { "5m": c5, "15m": c15, "1h": c1 } as const;
    const out: Row[] = [];
    for (const t of TFS) {
      const c = by[t.tf];
      if (c.length < 60) continue;
      for (const s of runStrategies({ candles: c, tf: t.tf, decimals: 2, prevDay, dailyTrend }).setups) {
        if (s.entry === null || s.stop === null) continue;
        out.push({
          s,
          tf: t.tf,
          label: t.label,
          validBars: t.bars,
          until: (s.time + t.bars * t.sec) * 1000,
          checks: confirmations(c, c1, s.direction),
        });
      }
    }
    return out.sort((a, b) => b.s.time - a.s.time);
  }, [c5, c15, c1, prevDay, dailyTrend]);

  const price = live.price;
  const fresh = rows.filter((r) => r.until > now);
  const accepted = Object.values(decisions).filter((d) => d.d === "accept").length;
  const rejected = Object.values(decisions).filter((d) => d.d === "reject").length;
  const soonest = [...fresh].sort((a, b) => a.until - b.until)[0];
  const list = (show === "all" ? rows : fresh)
    .filter((r) => side === "all" || r.s.direction === side)
    .filter((r) => show !== "open" || !decisions[r.s.id]);

  const decide = (r: Row, d: "accept" | "reject") => setDecisions((x) => ({ ...x, [r.s.id]: { d, at: now } }));
  const trade = (r: Row) => {
    const px = live.price ?? r.s.entry!;
    const lots = PAPER_LOTS;
    const target =
      r.s.target ??
      (r.s.direction === "long"
        ? px + (px - r.s.stop!) * settings.targetRR
        : px - (r.s.stop! - px) * settings.targetRR);
    const res = executeOpen(
      {
        symbol: "XAUUSD",
        side: r.s.direction === "long" ? 1 : -1,
        stop: r.s.stop,
        target,
        strategy: r.s.strategy,
        tf: r.tf,
        origin: "signal",
        requested: r.s.entry,
      },
      live.snap,
      live.state,
    );
    if (res.ok) setDecisions((x) => ({ ...x, [r.s.id]: { d: "accept", at: now, traded: true } }));
    setMsg(
      res.ok
        ? `Paper trade opened: ${lots.toFixed(2)} lots at ${f2(res.position.entry)}.`
        : `Not opened: ${res.error}.`,
    );
  };

  const state = c1.length ? live.state : h1.state;
  return (
    <Page>
      <PageHeader
        title="Signals and setups"
        subtitle="XAUUSD · review, accept or reject"
        chip={<StatusChip state={state} label={state === "live" ? h1.source : undefined} />}
      />
      <StatGrid>
        <Stat
          label="Active setups"
          value={fresh.length}
          sub={`${fresh.filter((r) => r.s.direction === "long").length} buy · ${fresh.filter((r) => r.s.direction === "short").length} sell`}
        />
        <Stat label="Accepted" value={accepted} tone={accepted ? "up" : undefined} sub="Recorded on this device" />
        <Stat label="Rejected" value={rejected} sub="Recorded on this device" />
        <Stat
          label="Next to expire"
          value={soonest ? `${left(soonest.until - now)} left` : "—"}
          sub={soonest ? `${soonest.s.strategy} · ${soonest.label}` : "Nothing live"}
        />
      </StatGrid>
      <Panel
        title="Trade setups"
        right={
          <>
            <Seg
              label="Side"
              value={side}
              onChange={setSide}
              options={[
                { id: "all", label: "All" },
                { id: "long", label: "Buy" },
                { id: "short", label: "Sell" },
              ]}
            />
            <Seg
              label="Show"
              value={show}
              onChange={setShow}
              options={[
                { id: "active", label: "Active" },
                { id: "open", label: "Not reviewed" },
                { id: "all", label: "All" },
              ]}
            />
          </>
        }
      >
        <p className="text-muted-foreground m-0 mb-3 text-[13px]">
          Accept or reject only records your choice on this device. After accepting you can open a paper trade at the
          live price, sized from your risk settings. Nothing is sent to a broker.
        </p>
        {msg && (
          <p role="status" className="bg-muted m-0 mb-3 rounded-lg px-3 py-2 text-[13px]">
            {msg}
          </p>
        )}
        {list.length === 0 ? (
          c1.length ? (
            <Empty>No setups match. New ones appear as bars close on 5m, 15m and 1H.</Empty>
          ) : h1.error ? (
            <ErrorNote>{h1.error}</ErrorNote>
          ) : (
            <Loading label="Loading candles…" rows={4} />
          )
        ) : (
          <div className="grid grid-cols-2 gap-6 @max-[900px]:grid-cols-1">
            {list.map((r) => {
              const s = r.s;
              const L = s.direction === "long";
              const risk = Math.abs(s.entry! - s.stop!);
              const tp = (k: number) => (L ? s.entry! + risk * k : s.entry! - risk * k);
              const tps = [
                [tp(1), 1],
                [tp(2), 2],
                s.target !== null && s.rr !== null && s.rr > 2 ? [s.target, s.rr] : [tp(3), 3],
              ];
              const ok = r.checks.filter((x) => x.ok).length;
              const dec = decisions[s.id];
              const expired = r.until <= now;
              return (
                <article key={`${r.tf}:${s.id}`} className={cn("rounded-xl border p-4", expired && "opacity-60")}>
                  <header className="flex flex-wrap items-center gap-2">
                    <Chip tone={L ? "up" : "down"}>{L ? "BUY" : "SELL"}</Chip>
                    <b className="text-[15px] font-semibold">{s.strategy}</b>
                    <Chip>{r.label}</Chip>
                    <span className="text-muted-foreground text-xs">
                      {formatIstDay(s.time * 1000)}, {formatIstTime(s.time * 1000)} IST
                    </span>
                  </header>
                  <p className="text-muted-foreground m-0 mt-1.5 text-xs">{s.reason}</p>
                  <dl className="num m-0 mt-3 grid grid-cols-5 gap-2 text-xs @max-[480px]:grid-cols-3">
                    <div>
                      <dt className="text-muted-foreground">Entry</dt>
                      <dd className="m-0 text-sm">{f2(s.entry!)}</dd>
                      {price !== null && <dd className="text-muted-foreground m-0">{signed(s.entry! - price)}</dd>}
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Stop-loss</dt>
                      <dd className="text-down m-0 text-sm">{f2(s.stop!)}</dd>
                      <dd className="text-muted-foreground m-0">Risk ${f2(risk)}</dd>
                    </div>
                    {tps.map(([p, k], i) => (
                      <div key={i}>
                        <dt className="text-muted-foreground">TP{i + 1}</dt>
                        <dd className="text-up m-0 text-sm">{f2(p)}</dd>
                        <dd className="text-muted-foreground m-0">1 : {k.toFixed(1)}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-3 text-xs">
                    <b className="font-medium">
                      {ok} of {r.checks.length} confirmations
                    </b>
                    <ul className="m-0 mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 p-0 @max-[480px]:grid-cols-1">
                      {r.checks.map((x) => (
                        <li key={x.label} className="flex list-none gap-1.5">
                          <span className={x.ok ? "text-up" : "text-down"} aria-label={x.ok ? "Agrees" : "Disagrees"}>
                            {x.ok ? "✓" : "✕"}
                          </span>
                          {x.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <footer className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground mr-auto text-xs" suppressHydrationWarning>
                      {expired
                        ? "Expired"
                        : `Valid ${r.validBars} bars · until ${formatIstTime(r.until)} IST · ${left(r.until - now)} left`}
                    </span>
                    {dec ? (
                      <>
                        <Chip tone={dec.d === "accept" ? "up" : "muted"}>
                          {dec.d === "accept" ? (dec.traded ? "Accepted · traded" : "Accepted") : "Rejected"}
                        </Chip>
                        {dec.d === "accept" && !dec.traded && !expired && (
                          <button
                            type="button"
                            onClick={() => trade(r)}
                            className="bg-primary text-primary-foreground min-h-9 rounded-lg px-3 text-[13px] font-medium pointer-coarse:min-h-10"
                          >
                            Open paper trade
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setDecisions((x) => {
                              const n = { ...x };
                              delete n[s.id];
                              return n;
                            })
                          }
                          className="text-muted-foreground min-h-9 rounded-lg px-2 text-[13px] underline-offset-2 hover:underline"
                        >
                          Undo
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => decide(r, "reject")}
                          className="min-h-9 rounded-lg border px-3 text-[13px] pointer-coarse:min-h-10"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => decide(r, "accept")}
                          className="bg-primary text-primary-foreground min-h-9 rounded-lg px-3 text-[13px] font-medium pointer-coarse:min-h-10"
                        >
                          Accept
                        </button>
                      </>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        )}
        <Note>
          Setups come from the strategy scanner on live candles. Confirmations are trend, momentum, VWAP and the hourly
          structure.
        </Note>
      </Panel>
    </Page>
  );
}
