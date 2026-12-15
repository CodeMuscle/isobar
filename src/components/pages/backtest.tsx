"use client";

import { useEffect, useState } from "react";
import {
  Chip,
  Empty,
  Field,
  inputCls,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Seg,
  Stat,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { LineChart } from "@/components/shell/line-chart";
import { useCalendar } from "@/hooks/use-calendar";
import { useHistory } from "@/hooks/use-history";
import { backtestPick, useRulebook } from "@/hooks/use-rulebook";
import { asClosed, backtest, type BtResult, type BtTrade, type Condition } from "@/lib/backtest";
import { stats, type Stats } from "@/lib/account";
import { formatNumber } from "@/lib/format";
import { barsFor, coverage, onHistoryChange, type HistTf } from "@/lib/history-db";
import { latest, type Params } from "@/lib/rulebook";
import { formatIstDate, formatIstDay, formatIstTime } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { PAPER_LOTS } from "@/lib/sequence";
import { ENTRY_TF } from "@/lib/strategies/gold-setups";
import { cn } from "@/lib/utils";
import { RuleTable } from "./rulebook";
import { money, pf, rr } from "./strategy-analytics";

type Tf = "1h" | "4h" | "1d";
const TF_LABEL: Record<Tf, string> = { "1h": "1H", "4h": "4H", "1d": "1D" };
const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)}`;
const dateIn = (ms: number) => new Date(ms + 19_800_000).toISOString().slice(0, 10);
const fromDate = (s: string, end = false) => Date.parse(`${s}T${end ? "23:59:59" : "00:00:00"}+05:30`);
const REASON = {
  stop: "Stop",
  target: "Target",
  cross: "EMA cross",
  time: "Time exit",
  end: "Still open at end",
} as const;
const TF_HIST: Record<Tf, HistTf> = { "1h": "H1", "4h": "H4", "1d": "D1" };

/** Gold bars imported into this browser for a timeframe, built from a finer one if need be. */
function useImported(tf: Tf | null) {
  const [state, setState] = useState<{ key: string; bars: Candle[] | null; from: HistTf | null; error: string | null }>(
    {
      key: "",
      bars: null,
      from: null,
      error: null,
    },
  );
  const [version, setVersion] = useState(0);
  useEffect(() => onHistoryChange(() => setVersion((v) => v + 1)), []);
  useEffect(() => {
    if (!tf) return;
    let stop = false;
    const key = `${tf}:${version}`;
    coverage()
      .then((cov) => barsFor(TF_HIST[tf], cov))
      .then((r) => !stop && setState({ key, bars: r?.bars ?? null, from: r?.from ?? null, error: null }))
      .catch(
        (e: unknown) =>
          !stop &&
          setState({ key, bars: null, from: null, error: e instanceof Error ? e.message : "Couldn't read history" }),
      );
    return () => {
      stop = true;
    };
  }, [tf, version]);
  const current = tf !== null && state.key === `${tf}:${version}`;
  return { ...state, bars: current ? state.bars : null, loading: tf !== null && !current };
}

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

interface Run {
  label: string;
  params: Params;
  res: BtResult;
  s: Stats;
  candles: Candle[];
}

export function Backtest() {
  const [book, , ready] = useRulebook();
  const [pick] = backtestPick.use();
  const cal = useCalendar();
  const [tf, setTf] = useState<Tf>("1h");
  const [source, setSource] = useState<"live" | "imported">("live");
  const h = useHistory("XAUUSD", tf, false);
  const imp = useImported(source === "imported" ? tf : null);
  const [choice, setChoice] = useState<string | null>(null);
  const [cfg, setCfg] = useState({
    balance: "50000",
    lots: PAPER_LOTS.toFixed(2),
    risk: "",
    spread: "0.20",
    commission: "7",
    slippage: "0.05",
    from: "",
    to: "",
  });
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [cmp, setCmp] = useState<{ a: string; b: string; out: Run[] | null }>({ a: "", b: "", out: null });
  const [step, setStep] = useState<number | null>(null);

  const options = book.flatMap((s) =>
    s.versions.map((v) => ({
      key: `${s.id}@${v.v}`,
      label: `${s.name} v${v.v}${v.v === latest(s).v ? "" : " (older)"}`,
      params: v.params,
    })),
  );
  const defaultKey =
    pick && options.some((o) => o.key === `${pick.id}@${pick.v}`)
      ? `${pick.id}@${pick.v}`
      : book[0]
        ? `${book[0].id}@${latest(book[0]).v}`
        : "";
  const key = choice && options.some((o) => o.key === choice) ? choice : defaultKey;
  const opt = options.find((o) => o.key === key);

  const c = source === "imported" ? (imp.bars ?? []) : h.candles;
  const first = c[0]?.time ? c[0].time * 1000 : null;
  const lastT = c.length ? c[c.length - 1].time * 1000 : null;
  const from = cfg.from ? fromDate(cfg.from) : (first ?? 0);
  const to = cfg.to ? fromDate(cfg.to, true) : (lastT ?? 0);
  const slice = c.filter((k) => k.time * 1000 >= from && k.time * 1000 <= to);
  const n = (s: string) => Number(s);
  const costsOk =
    [cfg.balance, cfg.spread, cfg.commission, cfg.slippage].every((v) => Number.isFinite(n(v)) && n(v) >= 0) &&
    n(cfg.balance) > 0 &&
    (cfg.risk === "" || (n(cfg.risk) > 0 && n(cfg.risk) <= 10)) &&
    (cfg.lots === "" || (n(cfg.lots) >= 0.01 && n(cfg.lots) <= 50));
  const canRun = Boolean(opt) && slice.length > 80 && costsOk && busy === null;

  const go = async (label: string, params: Params): Promise<Run> => {
    const res = await backtest(
      slice,
      params,
      {
        balance: n(cfg.balance),
        riskPct: cfg.risk === "" ? null : n(cfg.risk),
        lots: cfg.lots === "" ? null : n(cfg.lots),
        spread: n(cfg.spread),
        commission: n(cfg.commission),
        slippage: n(cfg.slippage),
      },
      {
        tf: "1h",
        events: cal.data?.events ?? [],
        onProgress: async (d) => {
          setBusy(d);
          await nextFrame();
        },
      },
    );
    return { label, params, res, s: stats(asClosed(res.trades), n(cfg.balance)), candles: slice };
  };
  const start = async () => {
    if (!opt) return;
    setBusy(0);
    const r = await go(opt.label, opt.params);
    setRun(r);
    setStep(null);
    setBusy(null);
  };
  const compare = async () => {
    const a = options.find((o) => o.key === (cmp.a || options[0]?.key));
    const b = options.find((o) => o.key === (cmp.b || options[1]?.key || options[0]?.key));
    if (!a || !b) return;
    setBusy(0);
    const ra = await go(a.label, a.params);
    const rb = await go(b.label, b.params);
    setCmp((x) => ({ ...x, out: [ra, rb] }));
    setBusy(null);
  };

  return (
    <Page>
      <PageHeader title="Backtest and replay" subtitle="Gold history · runs in this browser" />
      <PaperNotice>
        Runs in this browser, on live-feed candles or on history you imported. Past results do not predict future
        results.
      </PaperNotice>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
        <Panel title="Test settings">
          {!ready ? (
            <Loading label="Loading the rulebook…" rows={5} />
          ) : (
            <div className="grid gap-3">
              <Field label="Strategy">
                <select className={cn(inputCls, "font-sans")} value={key} onChange={(e) => setChoice(e.target.value)}>
                  {options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid gap-1.5 text-[13px]">
                <span>Data</span>
                <Seg
                  label="Data"
                  value={source}
                  onChange={(v) => {
                    setSource(v);
                    setRun(null);
                    setCfg((x) => ({ ...x, from: "", to: "" }));
                  }}
                  options={[
                    { id: "live" as const, label: "Live feed" },
                    { id: "imported" as const, label: "Imported history" },
                  ]}
                />
              </div>
              <div className="grid gap-1.5 text-[13px]">
                <span>Timeframe</span>
                <Seg
                  label="Timeframe"
                  value={tf}
                  onChange={(v) => {
                    setTf(v);
                    setRun(null);
                  }}
                  options={(["1h", "4h", "1d"] as const).map((t) => ({ id: t, label: TF_LABEL[t] }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-3 @max-[420px]:grid-cols-1">
                <Field label="From">
                  <input
                    type="date"
                    className={inputCls}
                    min={first ? dateIn(first) : undefined}
                    max={lastT ? dateIn(lastT) : undefined}
                    value={cfg.from || (first ? dateIn(first) : "")}
                    onChange={(e) => setCfg({ ...cfg, from: e.target.value })}
                  />
                </Field>
                <Field label="To">
                  <input
                    type="date"
                    className={inputCls}
                    min={first ? dateIn(first) : undefined}
                    max={lastT ? dateIn(lastT) : undefined}
                    value={cfg.to || (lastT ? dateIn(lastT) : "")}
                    onChange={(e) => setCfg({ ...cfg, to: e.target.value })}
                  />
                </Field>
                <Field label="Starting balance ($)">
                  <input
                    inputMode="decimal"
                    className={inputCls}
                    value={cfg.balance}
                    onChange={(e) => setCfg({ ...cfg, balance: e.target.value })}
                  />
                </Field>
                <Field label="Lots per trade" hint="Paper trades use 0.50 · blank sizes by risk">
                  <input
                    inputMode="decimal"
                    className={inputCls}
                    value={cfg.lots}
                    onChange={(e) => setCfg({ ...cfg, lots: e.target.value })}
                  />
                </Field>
                <Field label="Risk per trade (%)" hint="Used when lots is blank">
                  <input
                    inputMode="decimal"
                    className={inputCls}
                    placeholder={opt ? String(opt.params.riskPct) : ""}
                    value={cfg.risk}
                    onChange={(e) => setCfg({ ...cfg, risk: e.target.value })}
                  />
                </Field>
                <Field label="Spread ($ per oz)">
                  <input
                    inputMode="decimal"
                    className={inputCls}
                    value={cfg.spread}
                    onChange={(e) => setCfg({ ...cfg, spread: e.target.value })}
                  />
                </Field>
                <Field label="Commission ($ per lot, round trip)">
                  <input
                    inputMode="decimal"
                    className={inputCls}
                    value={cfg.commission}
                    onChange={(e) => setCfg({ ...cfg, commission: e.target.value })}
                  />
                </Field>
                <Field label="Slippage ($ per oz, each side)">
                  <input
                    inputMode="decimal"
                    className={inputCls}
                    value={cfg.slippage}
                    onChange={(e) => setCfg({ ...cfg, slippage: e.target.value })}
                  />
                </Field>
              </div>
              <p className="text-muted-foreground m-0 text-xs">
                {first && lastT
                  ? `Data available: ${formatIstDate(first)} to ${formatIstDate(lastT)} on ${TF_LABEL[tf]}${
                      source === "imported" && imp.from && imp.from !== TF_HIST[tf] ? ` (built from ${imp.from})` : ""
                    } (${c.length.toLocaleString("en-IN")} candles; ${slice.length.toLocaleString("en-IN")} in range).`
                  : source === "imported"
                    ? imp.loading
                      ? "Loading imported history…"
                      : (imp.error ??
                        "No imported history for this timeframe yet. Add some in Sync & connections → Price history.")
                    : (h.error ?? "Loading candles…")}{" "}
                Trades fill at the next candle&apos;s open. If a candle touches both stop and target, the stop counts
                first.
              </p>
              <button
                type="button"
                disabled={!canRun}
                onClick={() => void start()}
                className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40"
              >
                {busy !== null ? `Running… ${Math.round(busy * 100)}%` : "Run backtest"}
              </button>
              {!costsOk && (
                <p className="text-down m-0 text-xs">
                  Check the numbers: costs can&apos;t be negative, risk must be 10% or less and lots between 0.01 and
                  50.
                </p>
              )}
            </div>
          )}
        </Panel>
        <Panel title="Entry and exit rules">
          {opt ? <RuleTable p={opt.params} /> : <Empty>Pick a strategy.</Empty>}
          {opt?.params.entry === "scanner" && ENTRY_TF[opt.params.scanner] === "5m" && (
            <p className="border-amber/40 bg-amber/8 m-0 mt-3 rounded-lg border px-3 py-2 text-[13px]">
              {opt.params.scanner} enters on 5M bars, and backtests here run on 1H and higher, so it can&apos;t be
              tested yet. Its live setups and paper trades are on Signals and Strategy analytics.
            </p>
          )}
          <Note>
            The news filter uses the economic calendar the app has, which covers this week only. Edit these rules in the
            Strategy rulebook.
          </Note>
        </Panel>
      </div>

      {run && <Results run={run} step={step} setStep={setStep} />}

      <Panel title="Compare strategy versions">
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3 @max-[640px]:grid-cols-1">
          <Field label="Version A">
            <select
              className={cn(inputCls, "font-sans")}
              value={cmp.a || options[0]?.key || ""}
              onChange={(e) => setCmp({ ...cmp, a: e.target.value, out: null })}
            >
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Version B">
            <select
              className={cn(inputCls, "font-sans")}
              value={cmp.b || options[1]?.key || options[0]?.key || ""}
              onChange={(e) => setCmp({ ...cmp, b: e.target.value, out: null })}
            >
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <button
            type="button"
            disabled={!canRun}
            onClick={() => void compare()}
            className="min-h-10 rounded-lg border px-4 text-sm disabled:opacity-40"
          >
            Compare versions
          </button>
        </div>
        {cmp.out && (
          <TableWrap className="mt-3">
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>Measure</th>
                  {cmp.out.map((r, i) => (
                    <th key={i} className={cn(th, "text-right")}>
                      {r.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["Trades", (s: Stats) => String(s.trades)],
                    ["Win rate", (s: Stats) => (s.winRate !== null ? `${Math.round(s.winRate)}%` : "—")],
                    ["Net profit", (s: Stats) => money(s.net)],
                    ["Profit factor", (s: Stats) => pf(s.profitFactor)],
                    ["Average R:R", (s: Stats) => rr(s.avgRR)],
                    ["Expectancy", (s: Stats) => (s.expectancy !== null ? money(s.expectancy) : "—")],
                    ["Max drawdown", (s: Stats) => `${money(-s.maxDD)} (${s.maxDDPct.toFixed(1)}%)`],
                  ] as const
                ).map(([k, f]) => (
                  <tr key={k}>
                    <td className={cn(td, "font-sans")}>{k}</td>
                    {cmp.out!.map((r, i) => (
                      <td key={i} className={cn(td, "text-right")}>
                        {f(r.s)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Note>
          Both run on the settings above: same dates, timeframe, balance, costs and lot size. With lots blank, each
          version sizes trades by its own risk per trade unless you set one above.
        </Note>
      </Panel>
    </Page>
  );
}

function Results({ run, step, setStep }: { run: Run; step: number | null; setStep: (v: number | null) => void }) {
  const { s, res } = run;
  const conds: Condition[] = ["Trending up", "Trending down", "Ranging"];
  const at = step ?? run.candles.length - 1;
  return (
    <>
      <div className="grid grid-cols-6 gap-3 @max-[1200px]:grid-cols-3 @max-[560px]:grid-cols-2">
        <Stat label="Trades" value={s.trades} sub={`${s.wins} won · ${s.losses} lost`} />
        <Stat label="Win rate" value={s.winRate !== null ? `${Math.round(s.winRate)}%` : "—"} />
        <Stat label="Net profit" value={money(s.net)} tone={s.net >= 0 ? "up" : "down"} />
        <Stat label="Profit factor" value={pf(s.profitFactor)} />
        <Stat
          label="Max drawdown"
          value={money(-s.maxDD)}
          tone={s.maxDD ? "down" : undefined}
          sub={`${s.maxDDPct.toFixed(1)}% from peak`}
        />
        <Stat
          label="Expectancy"
          value={s.expectancy !== null ? money(s.expectancy) : "—"}
          sub={
            s.expectancyR !== null
              ? `${s.expectancyR >= 0 ? "+" : "−"}${Math.abs(s.expectancyR).toFixed(2)}R`
              : undefined
          }
        />
      </div>
      {Object.keys(res.skipped).length > 0 && (
        <p className="text-muted-foreground m-0 text-xs">
          Signals skipped:{" "}
          {Object.entries(res.skipped)
            .map(([k, v]) => `${k} ${v}`)
            .join(" · ")}
          .
        </p>
      )}
      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
        <Panel title="Equity curve" right={<span className="text-muted-foreground text-xs">{run.label}</span>}>
          {res.equity.length > 1 ? (
            <LineChart
              label="Backtest equity"
              height={220}
              times={res.equity.map((e) => e.time)}
              fmt={(v) => `$${Math.round(v).toLocaleString("en-US")}`}
              series={[
                { label: "Equity", values: res.equity.map((e) => e.equity), color: "var(--color-primary)", width: 2 },
              ]}
              hlines={[{ value: res.equity[0].equity, label: "Start", tone: "muted" }]}
            />
          ) : (
            <Empty>No trades in this range with these rules.</Empty>
          )}
        </Panel>
        <Panel title="Across market conditions">
          <table className="num w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={th}>Condition</th>
                <th className={cn(th, "text-right")}>Trades</th>
                <th className={cn(th, "text-right")}>Win rate</th>
                <th className={cn(th, "text-right")}>Net</th>
              </tr>
            </thead>
            <tbody>
              {conds.map((k) => {
                const ts = res.trades.filter((t) => t.condition === k);
                const w = ts.filter((t) => t.pnl > 0).length;
                const net = ts.reduce((a, t) => a + t.pnl, 0);
                return (
                  <tr key={k}>
                    <td className={cn(td, "font-sans")}>{k}</td>
                    <td className={cn(td, "text-right")}>{ts.length}</td>
                    <td className={cn(td, "text-right")}>
                      {ts.length ? `${Math.round((w / ts.length) * 100)}%` : "—"}
                    </td>
                    <td className={cn(td, "text-right", ts.length && (net >= 0 ? "text-up" : "text-down"))}>
                      {ts.length ? money(net) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Note>Condition at entry, from the slope of the slow EMA against ATR.</Note>
        </Panel>
      </div>

      <Panel
        title="Replay"
        right={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStep(Math.max(60, at - 1))}
              className="min-h-9 rounded-lg border px-3 text-[13px] pointer-coarse:min-h-10"
              aria-label="Back one candle"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => setStep(Math.min(run.candles.length - 1, at + 1))}
              className="min-h-9 rounded-lg border px-3 text-[13px] pointer-coarse:min-h-10"
              aria-label="Forward one candle"
            >
              ›
            </button>
          </div>
        }
      >
        <input
          type="range"
          aria-label="Replay position"
          className="accent-primary w-full"
          min={60}
          max={run.candles.length - 1}
          value={at}
          onChange={(e) => setStep(Number(e.target.value))}
        />
        <ReplayChart candles={run.candles} trades={res.trades} at={at} />
        <p className="text-muted-foreground m-0 mt-2 text-xs">
          {formatIstDay(run.candles[at].time * 1000)}, {formatIstTime(run.candles[at].time * 1000)} IST · equity{" "}
          {money(res.trades.filter((t) => t.exitIndex <= at).reduce((a, t) => a + t.pnl, 0))} so far
        </p>
      </Panel>

      <Panel title="Historical trades">
        {res.trades.length ? (
          <TableWrap>
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  {[
                    "Entry IST",
                    "Side",
                    "Entry",
                    "Stop",
                    "Target",
                    "Exit",
                    "Lots",
                    "Exit reason",
                    "Condition",
                    "Result",
                  ].map((x, i) => (
                    <th key={x} className={cn(th, i >= 2 && i <= 6 && "text-right")}>
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...res.trades]
                  .reverse()
                  .slice(0, 200)
                  .map((t, i) => (
                    <tr key={i}>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>{when(t.entryTime)}</td>
                      <td className={td}>
                        <Chip tone={t.side === 1 ? "up" : "down"}>{t.side === 1 ? "BUY" : "SELL"}</Chip>
                      </td>
                      <td className={cn(td, "text-right")}>{formatNumber(t.entry, 2)}</td>
                      <td className={cn(td, "text-right")}>{formatNumber(t.stop, 2)}</td>
                      <td className={cn(td, "text-right")}>{formatNumber(t.target, 2)}</td>
                      <td className={cn(td, "text-right")}>{formatNumber(t.exit, 2)}</td>
                      <td className={cn(td, "text-right")}>{t.lots.toFixed(2)}</td>
                      <td className={cn(td, "font-sans")}>{REASON[t.reason]}</td>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>{t.condition}</td>
                      <td className={cn(td, t.pnl >= 0 ? "text-up" : "text-down")}>{money(t.pnl)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <Empty>No trades.</Empty>
        )}
      </Panel>
    </>
  );
}

function ReplayChart({ candles, trades, at }: { candles: Candle[]; trades: BtTrade[]; at: number }) {
  const lo0 = Math.max(0, at - 79);
  const view = candles.slice(lo0, at + 1);
  const hi = Math.max(...view.map((k) => k.high));
  const lo = Math.min(...view.map((k) => k.low));
  const pad = (hi - lo) * 0.06 || 1;
  const y = (p: number) => ((hi + pad - p) / (hi - lo + 2 * pad)) * 100;
  const w = 100 / 80;
  const x = (i: number) => (i - lo0) * w + w / 2;
  const open = trades.find((t) => t.entryIndex <= at && t.exitIndex > at);
  return (
    <div className="relative mt-2 h-[260px] @max-[640px]:h-[200px]">
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Replay of candles and trades"
      >
        {open && (
          <>
            <line
              x1="0"
              x2="100"
              y1={y(open.stop)}
              y2={y(open.stop)}
              stroke="var(--color-down)"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1="0"
              x2="100"
              y1={y(open.target)}
              y2={y(open.target)}
              stroke="var(--color-up)"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1="0"
              x2="100"
              y1={y(open.entry)}
              y2={y(open.entry)}
              stroke="var(--color-primary)"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
        {view.map((k, j) => {
          const i = lo0 + j;
          const col = k.close >= k.open ? "var(--color-up)" : "var(--color-down)";
          return (
            <g key={k.time}>
              <line x1={x(i)} x2={x(i)} y1={y(k.high)} y2={y(k.low)} stroke={col} vectorEffect="non-scaling-stroke" />
              <rect
                x={x(i) - w * 0.3}
                width={w * 0.6}
                y={y(Math.max(k.open, k.close))}
                height={Math.max(0.3, Math.abs(y(k.open) - y(k.close)))}
                fill={col}
              />
            </g>
          );
        })}
      </svg>
      {trades
        .filter((t) => t.entryIndex >= lo0 && t.entryIndex <= at)
        .map((t) => (
          <span
            key={`e${t.entryIndex}`}
            className={cn(
              "absolute -translate-x-1/2 text-[11px] font-bold",
              t.side === 1 ? "text-up translate-y-1" : "text-down -translate-y-full",
            )}
            style={{
              left: `${x(t.entryIndex)}%`,
              top: `${y(t.side === 1 ? candles[t.entryIndex].low : candles[t.entryIndex].high)}%`,
            }}
          >
            {t.side === 1 ? "▲" : "▼"}
          </span>
        ))}
      {trades
        .filter((t) => t.exitIndex >= lo0 && t.exitIndex <= at)
        .map((t) => (
          <span
            key={`x${t.exitIndex}`}
            className={cn(
              "absolute -translate-x-1/2 -translate-y-1/2 text-[10px]",
              t.pnl >= 0 ? "text-up" : "text-down",
            )}
            style={{ left: `${x(t.exitIndex)}%`, top: `${y(t.exit)}%` }}
          >
            ●
          </span>
        ))}
    </div>
  );
}
