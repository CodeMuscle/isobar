"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Chip,
  Empty,
  ErrorNote,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Seg,
  Stat,
  StatGrid,
} from "@/components/shell/page";
import { errorOf, ownerFetch, useOwnerKey } from "@/hooks/use-owner";
import { runnerStore } from "@/hooks/use-runner";
import { pushConfig } from "@/hooks/use-server-runner";
import { formatNumber } from "@/lib/format";
import {
  applyVerdicts,
  historyShortfall,
  byMonth,
  encodeBars,
  HistoryReader,
  KEEP_RULES,
  WATCH_RECENT_AVG_R,
  type ReviewReport,
  type ReviewStrategy,
  type Verdict,
} from "@/lib/review";
import { formatIstDate, formatIstTime } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";
import { zipEntries } from "@/lib/zip";

const VERDICT: Record<Verdict, { label: string; tone: "up" | "amber" | "down" }> = {
  keep: { label: "Keep", tone: "up" },
  watch: { label: "Watch", tone: "amber" },
  off: { label: "Switch off", tone: "down" },
};
const BTN = "bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium";
const BTN2 = "hover:bg-accent min-h-10 rounded-lg border px-4 text-sm";
const signed = (v: number, d = 1) => (v > 0 ? "+" : "") + formatNumber(v, d);
const month = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

type Loaded = { report: ReviewReport | null; index: Record<string, number> };

/** The daily strategy review: verdicts for every strategy, applying them to the bot, and the price history behind them. */
export function StrategyReview() {
  const key = useOwnerKey();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await ownerFetch("/api/review").catch(() => null);
    if (!res) return setError("Can't reach the app server. Check your connection and reload.");
    if (!res.ok) return setError(await errorOf(res));
    setError(null);
    setData((await res.json()) as Loaded);
  }, []);

  useEffect(() => {
    if (!key) return;
    let live = true;
    void ownerFetch("/api/review")
      .then(async (res) => {
        if (!live) return;
        if (!res.ok) return setError(await errorOf(res));
        setData((await res.json()) as Loaded);
      })
      .catch(() => live && setError("Can't reach the app server. Check your connection and reload."));
    return () => {
      live = false;
    };
  }, [key]);

  const report = data?.report ?? null;
  const count = (v: Verdict) => report?.strategies.filter((s) => s.verdict === v).length ?? 0;

  return (
    <Page>
      <PageHeader title="Strategy review" subtitle="Every strategy, tested each day on all of gold's history" />
      <PaperNotice>
        Verdicts come from backtests on past prices. Nothing changes in the bot until you apply them here.
      </PaperNotice>
      {!key ? (
        <Panel>
          <p className="m-0 text-sm">
            Enter the owner passphrase on <Link href="/settings">Sync &amp; connections</Link> to see the review. It
            lives on the app&apos;s server, like the always-on runner.
          </p>
        </Panel>
      ) : error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data ? (
        <Panel>
          <Loading label="Loading the latest review" />
        </Panel>
      ) : (
        <>
          <StatGrid>
            <Stat
              label="Last review"
              value={report ? formatIstDate(report.generatedAt) : "Not yet"}
              sub={
                report
                  ? `${formatIstTime(report.generatedAt)} IST · took ${Math.round(report.durationSec / 60)} min`
                  : "Runs every day"
              }
            />
            <Stat
              label="Tested on"
              value={report ? `${month(report.dataFrom)} – ${month(report.dataTo)}` : "—"}
              sub={report ? `${formatNumber(report.bars, 0)} five-minute bars` : "Upload the history below"}
            />
            <Stat
              label="Keep"
              value={report ? count("keep") : "—"}
              tone="up"
              sub="Clear every rule"
              testId="review-keep"
            />
            <Stat
              label="Watch or switch off"
              value={report ? count("watch") + count("off") : "—"}
              tone="down"
              sub={report ? `${count("watch")} watch, ${count("off")} switch off` : undefined}
            />
          </StatGrid>
          {report ? <Verdicts report={report} /> : <FirstRun hasHistory={Object.keys(data.index).length > 0} />}
          <History index={data.index} onDone={load} />
          <Rules />
        </>
      )}
    </Page>
  );
}

function FirstRun({ hasHistory }: { hasHistory: boolean }) {
  return (
    <Panel title="No review yet">
      <p className="m-0 text-sm text-pretty">
        {hasHistory
          ? "The history is stored. The first review runs at about 08:53 IST, or start it now: on GitHub, open the repository's Actions tab, pick Strategy review, then Run workflow."
          : "Upload gold's price history below first. The review then runs every day at about 08:53 IST."}
      </p>
    </Panel>
  );
}

function Verdicts({ report }: { report: ReviewReport }) {
  const [filter, setFilter] = useState<"all" | Verdict>("all");
  const [runner, setRunner] = runnerStore.use();
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const shown = report.strategies.filter((s) => filter === "all" || s.verdict === filter);
  const nextOff = applyVerdicts(runner.off, report);
  const turnOn = runner.off.filter((n) => !nextOff.includes(n));
  const turnOff = nextOff.filter((n) => !runner.off.includes(n));
  const changes = turnOn.length + turnOff.length;
  const short = historyShortfall(report);

  const apply = async () => {
    setRunner((r) => ({ ...r, off: applyVerdicts(r.off, report) }));
    setConfirm(false);
    if (runner.where === "server") {
      const r = await pushConfig();
      setMsg(
        r.ok
          ? "Applied, and sent to the always-on runner."
          : `Applied on this device; the server didn't take it: ${r.error}`,
      );
    } else setMsg("Applied. The runner uses the new list from its next check.");
  };

  return (
    <>
      <Panel
        id="apply"
        title="Apply to the bot"
        right={
          <Chip tone={short ? "down" : changes ? "amber" : "muted"}>
            {short ? "Can't apply" : changes ? `${changes} changes` : "Up to date"}
          </Chip>
        }
      >
        {short ? (
          <ErrorNote>
            <span data-testid="review-short-history">
              {short}, then the next review can be applied. The bot keeps its current strategies meanwhile.
            </span>
          </ErrorNote>
        ) : changes ? (
          <div className="grid gap-3 text-[13px]">
            <p className="m-0 text-pretty">
              Applying turns on every strategy marked Keep and switches off every other one this review covers.
              Strategies it doesn&apos;t cover stay as they are.
            </p>
            {turnOn.length > 0 && (
              <p className="m-0">
                <b className="text-up">Turn on:</b> {turnOn.join(", ")}
              </p>
            )}
            {turnOff.length > 0 && (
              <p className="m-0">
                <b className="text-down">Switch off:</b> {turnOff.join(", ")}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {!confirm ? (
                <button type="button" className={BTN} onClick={() => setConfirm(true)}>
                  Apply these changes
                </button>
              ) : (
                <>
                  <button type="button" className={BTN} onClick={() => void apply()} data-testid="review-apply">
                    Yes, change the bot
                  </button>
                  <button type="button" className={BTN2} onClick={() => setConfirm(false)}>
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <p className="m-0 text-[13px]">The bot already trades exactly the strategies this review keeps.</p>
        )}
        {msg && (
          <p className="text-muted-foreground m-0 mt-3 text-[13px]" aria-live="polite">
            {msg}
          </p>
        )}
      </Panel>
      <Panel
        id="verdicts"
        title="Verdicts"
        right={
          <Seg
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { id: "all", label: "All" },
              { id: "keep", label: "Keep" },
              { id: "watch", label: "Watch" },
              { id: "off", label: "Switch off" },
            ]}
          />
        }
      >
        {shown.length ? (
          <ul className="m-0 grid list-none gap-3 p-0" data-testid="review-list">
            {shown.map((s) => (
              <StrategyCard key={s.name} s={s} on={s.traded ? !runner.off.includes(s.name) : null} />
            ))}
          </ul>
        ) : (
          <Empty>No strategy has this verdict.</Empty>
        )}
      </Panel>
    </>
  );
}

function StrategyCard({ s, on }: { s: ReviewStrategy; on: boolean | null }) {
  const v = VERDICT[s.verdict];
  const max = Math.max(1, ...s.byYear.map((y) => Math.abs(y.r)));
  const stats: [string, string, string?][] = [
    ["Trades", formatNumber(s.trades, 0)],
    ["Win rate", `${formatNumber(s.winRate, 0)}%`],
    ["Profit factor", formatNumber(s.profitFactor, 2), s.profitFactor >= 1 ? "text-up" : "text-down"],
    ["Avg a trade", `${signed(s.avgR, 2)}R`, s.avgR >= 0 ? "text-up" : "text-down"],
    ["Worst drawdown", `${formatNumber(s.maxDrawdownPct, 1)}%`],
    ["Profitable years", `${s.profitableYears} of ${s.years}`],
    ["Last 3 years", `${signed(s.recentR)}R`, s.recentR >= 0 ? "text-up" : "text-down"],
    ["Last 12 months", `${signed(s.last12R)}R`, s.last12R >= 0 ? "text-up" : "text-down"],
  ];
  return (
    <li className="rounded-lg border p-4" data-verdict={s.verdict}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="mr-auto min-w-0 text-sm">{s.name}</b>
        <Chip>{s.group}</Chip>
        {on === null ? (
          <Chip>Not traded by the bot</Chip>
        ) : (
          <Chip tone={on ? "blue" : "muted"}>{on ? "Bot: on" : "Bot: off"}</Chip>
        )}
        <Chip tone={v.tone}>{v.label}</Chip>
      </div>
      <dl className="m-0 mt-3 grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-x-4 gap-y-2 text-[13px]">
        {stats.map(([label, value, tone]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className={cn("m-0 font-medium tabular-nums", tone)}>{value}</dd>
          </div>
        ))}
      </dl>
      {s.byYear.length > 0 && (
        <div className="mt-3">
          <div
            className="flex h-12 items-center gap-[2px]"
            role="img"
            aria-label={`Result in R by year: ${s.byYear.map((y) => `${y.year} ${signed(y.r)}`).join(", ")}`}
          >
            {s.byYear.map((y) => (
              <span
                key={y.year}
                className="flex h-full min-w-0 flex-1 flex-col justify-center"
                title={`${y.year}: ${signed(y.r)}R, ${y.trades} trades`}
              >
                <span className="flex h-1/2 items-end">
                  {y.r > 0 && (
                    <span className="bg-up block w-full rounded-t-sm" style={{ height: `${(y.r / max) * 100}%` }} />
                  )}
                </span>
                <span className="flex h-1/2 items-start">
                  {y.r < 0 && (
                    <span className="bg-down block w-full rounded-b-sm" style={{ height: `${(-y.r / max) * 100}%` }} />
                  )}
                </span>
              </span>
            ))}
          </div>
          <div className="text-muted-foreground flex justify-between text-[11px] tabular-nums">
            <span>{s.byYear[0].year}</span>
            <span>Each year&apos;s result</span>
            <span>{s.byYear[s.byYear.length - 1].year}</span>
          </div>
        </div>
      )}
      <ul className="text-muted-foreground m-0 mt-3 grid list-disc gap-1 pl-5 text-[13px]">
        {s.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </li>
  );
}

const MONTHS_FROM_2020 = Date.UTC(2020, 0, 1) / 1000;
const DUKASCOPY_CMD = "npx dukascopy-node -i xauusd -from 2009-01-01 -t m5 -f csv";

function History({ index, onDone }: { index: Record<string, number>; onDone: () => Promise<void> }) {
  const months = Object.keys(index).sort();
  const bars = Object.values(index).reduce((a, b) => a + b, 0);
  const [status, setStatus] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);

  const send = async (list: Candle[], label: string) => {
    const groups = [...byMonth(list.sort((a, b) => a.time - b.time))];
    for (const [i, [m, rows]] of groups.entries()) {
      if (stop.current) throw new Error("Stopped");
      setStatus(`${label}: sending ${m} (${i + 1} of ${groups.length})`);
      const res = await ownerFetch(`/api/review/bars?month=${m}`, {
        method: "PUT",
        headers: { "Content-Type": "text/plain" },
        body: encodeBars(rows),
      });
      if (!res.ok) throw new Error(`${m}: ${await errorOf(res)}`);
    }
    return groups.length;
  };

  const upload = async (files: File[]) => {
    setBusy(true);
    setErr(null);
    stop.current = false;
    let sent = 0;
    try {
      const sorted = files.sort((a, b) => a.name.localeCompare(b.name));
      for (const f of sorted) {
        setStatus(`Reading ${f.name}`);
        const into = new Map<number, Candle>();
        if (/\.zip$/i.test(f.name)) {
          let used = 0;
          for (const e of zipEntries(await f.arrayBuffer()))
            if (/\.(csv|txt)$/i.test(e.name) && !/readme|histdata_com\.txt/i.test(e.name)) {
              const r = new HistoryReader(into);
              for (const line of new TextDecoder().decode(await e.bytes()).split("\n")) r.push(line);
              const bad = r.problem(`${f.name} (${e.name})`);
              if (bad && r.used) throw new Error(bad);
              used += r.used;
            }
          if (!used) throw new Error(`${f.name} has no price lines Isobar can read`);
        } else {
          // Read as a stream: a Dukascopy CSV of all the years runs to hundreds of megabytes.
          const r = new HistoryReader(into);
          let rest = "";
          let read = 0;
          const reader = f.stream().pipeThrough(new TextDecoderStream()).getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (stop.current) {
              await reader.cancel();
              throw new Error("Stopped");
            }
            const lines = (rest + value).split("\n");
            rest = lines.pop() ?? "";
            for (const line of lines) r.push(line);
            read += value.length;
            setStatus(`Reading ${f.name}: ${Math.min(99, Math.round((read / Math.max(1, f.size)) * 100))}%`);
          }
          r.push(rest);
          const bad = r.problem(f.name);
          if (bad) throw new Error(bad);
        }
        sent += await send([...into.values()], f.name);
      }
      setStatus(
        `Done: ${sent} month${sent === 1 ? "" : "s"} sent from ${files.length} file${files.length === 1 ? "" : "s"}.`,
      );
      await onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      id="history"
      title="Price history"
      right={<Chip>{months.length ? `${months.length} months` : "Empty"}</Chip>}
    >
      <div className="grid gap-3 text-[13px]">
        <p className="m-0 text-pretty">
          {months.length
            ? `Stored: ${months[0]} to ${months[months.length - 1]}, ${formatNumber(bars, 0)} five-minute bars. The always-on runner adds the newest bars about once an hour, so this stays current by itself.`
            : "Nothing stored yet. Upload gold's one-minute history once, from HistData.com or Dukascopy; after that the always-on runner keeps it current."}
        </p>
        <p className="m-0 font-medium">Either, from HistData.com:</p>
        <ol className="m-0 grid list-decimal gap-1 pl-5">
          <li>
            On histdata.com: Download Free Forex Data → ASCII or MetaTrader → 1-Minute Bar Quotes → XAU/USD, then each
            year&apos;s file (and each month of this year).
          </li>
          <li>Pick all the ZIP files below, as they are.</li>
        </ol>
        <p className="m-0 font-medium">Or, from Dukascopy, on a computer with Node.js:</p>
        <ol className="m-0 grid list-decimal gap-1 pl-5">
          <li>
            Run this in a terminal. It downloads at Dukascopy&apos;s own pace and can take an hour or more:
            <code className="bg-muted mt-1 block rounded-md px-2 py-1.5 text-xs break-words select-all">
              {DUKASCOPY_CMD}
            </code>
          </li>
          <li>Pick the CSV file it writes in its download folder below.</li>
        </ol>
        <p className="text-muted-foreground m-0">Reading and sending takes a few minutes; keep this page open.</p>
        <div className="flex flex-wrap items-center gap-2">
          <label
            className={cn(BTN, "inline-flex cursor-pointer items-center", busy && "pointer-events-none opacity-60")}
          >
            <input
              type="file"
              multiple
              accept=".zip,.csv,.txt"
              className="sr-only"
              disabled={busy}
              data-testid="history-files"
              onChange={(e) => {
                if (e.target.files?.length) void upload([...e.target.files]);
                e.target.value = "";
              }}
            />
            Choose history files
          </label>
          {busy && (
            <button type="button" className={BTN2} onClick={() => (stop.current = true)}>
              Stop
            </button>
          )}
        </div>
        {status && (
          <p className="text-muted-foreground m-0" aria-live="polite" data-testid="history-status">
            {status}
          </p>
        )}
        {err && <ErrorNote>{err}</ErrorNote>}
        <Note>
          HistData gives New York standard time all year and Dukascopy UTC; Isobar stores both in UTC. Uploading the
          same files again only replaces the same bars. Bars from before{" "}
          {new Date(MONTHS_FROM_2020 * 1000).getUTCFullYear()} make the test slower but more telling: keep them.
        </Note>
      </div>
    </Panel>
  );
}

function Rules() {
  const k = KEEP_RULES;
  return (
    <Panel id="rules" title="How the verdicts work">
      <div className="grid gap-3 text-[13px] text-pretty">
        <p className="m-0">
          Every day at about 08:53 IST, a GitHub job backtests each strategy on all the stored history with
          Isobar&apos;s own backtester: a $50,000 account, 0.5% risk a trade, $0.20 spread, $7 commission and $0.05
          slippage. One rule set for all, fixed in advance, so a lucky streak can&apos;t pick the winners.
        </p>
        <p className="m-0">
          <b className="text-up">Keep</b> needs all of: at least {k.minTrades} trades; profit factor of{" "}
          {k.minProfitFactor} or more; a positive average after costs; profitable in at least{" "}
          {Math.round(k.minProfitableYears * 100)}% of its years; money made over the last three years; and a worst
          drawdown under {k.maxDrawdownPct}%.
        </p>
        <p className="m-0">
          <b className="text-amber">Watch</b>: misses the bar, but made {WATCH_RECENT_AVG_R}R a trade or more over the
          last three years. It stays off until it clears every rule. <b className="text-down">Switch off</b>: everything
          else.
        </p>
        <p className="m-0">
          Limits: no historical news calendar, so the test doesn&apos;t skip CPI, NFP and FOMC as the bot does; spreads
          before 2015 were often wider; past results don&apos;t promise future ones.
        </p>
      </div>
    </Panel>
  );
}
