"use client";

import { openTradeDetail } from "@/hooks/use-chats";
import { tpsOf } from "@/lib/tp-levels";
import Link from "next/link";
import { Fragment, useState } from "react";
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
  StatGrid,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { Mt5Account } from "@/components/shell/mt5-account";
import { CandleChart } from "@/components/dashboard/candle-chart";
import { LiveTrades, MoveConfirm, useChartTrades } from "@/components/trades/chart-trades";
import { useHistory, type AnyTf } from "@/hooks/use-history";
import { logMod, useAccount } from "@/hooks/use-account";
import { useMarketStream } from "@/hooks/market-stream";
import { updatePaper } from "@/hooks/use-desk";
import { executeClose } from "@/hooks/use-trading";
import { pnlAt, riskFromHere } from "@/lib/account";
import { validateLevels, type Position } from "@/lib/desk";
import { formatNumber, signed } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { formatIstDay, formatIstTime, istDayStart, splitDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

const money = (v: number) => signed(v, 2, "$");
const usd = (v: number) => `$${formatNumber(v, 2)}`;
const REASON = {
  manual: "Manual",
  stop: "Stop-loss",
  target: "Take-profit",
  kill: "Emergency close",
  import: "Imported",
  rule: "Sequence rule",
  time: "Time exit",
} as const;
const dur = (ms: number) => {
  const d = splitDuration(Math.max(0, ms));
  return d.days ? `${d.days}d ${d.hours}h` : d.hours ? `${d.hours}h ${d.minutes}m` : `${d.minutes}m`;
};

export function Positions() {
  const { desk, summary, prices, now, ready } = useAccount();
  const { instruments } = useMarketStream();
  const [open, setOpen] = useState<string | null>(null);
  const ct = useChartTrades("XAUUSD");
  const closedToday = desk.closed.filter((c) => c.closedAt >= istDayStart(now)).sort((a, b) => b.closedAt - a.closedAt);

  return (
    <Page>
      <PageHeader title="Open positions" subtitle="Gold · paper account" />
      <PaperNotice />
      <StatGrid>
        <Stat
          label="Floating profit and loss"
          value={money(summary.floating)}
          tone={summary.floating >= 0 ? "up" : "down"}
          sub={`${summary.openCount} open position${summary.openCount === 1 ? "" : "s"}`}
        />
        <Stat label="Equity" value={usd(summary.equity)} sub={`Balance ${usd(summary.balance)}`} />
        <Stat
          label="Risk exposure"
          value={`${summary.exposurePct.toFixed(2)}%`}
          tone={summary.unprotected ? "down" : undefined}
          sub={
            summary.unprotected
              ? `${summary.unprotected} without a stop-loss`
              : `${usd(summary.openRisk)} if every stop is hit`
          }
        />
        <Stat
          label="Booked today"
          value={money(summary.bookedToday)}
          tone={summary.bookedToday > 0 ? "up" : summary.bookedToday < 0 ? "down" : undefined}
          sub={`${summary.tradesToday} trade${summary.tradesToday === 1 ? "" : "s"} today`}
        />
      </StatGrid>
      <Mt5Account />
      <TradesChart ct={ct} />

      <Panel
        title="Positions"
        right={
          <Link
            href="/risk-sizing"
            className="bg-primary text-primary-foreground inline-flex min-h-9 items-center rounded-lg px-3 text-[13px] font-medium pointer-coarse:min-h-10"
          >
            New trade
          </Link>
        }
      >
        {!ready ? (
          <Loading label="Loading open positions…" />
        ) : desk.open.length === 0 ? (
          <Empty>
            No open positions. Open one from Risk &amp; sizing, the overview&apos;s paper desk, or a signal.
          </Empty>
        ) : (
          <TableWrap>
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  {[
                    "Ticket",
                    "Side",
                    "Symbol",
                    "Entry",
                    "Current",
                    "Lots",
                    "Stop-loss",
                    "TP1 · TP2 · TP3",
                    "Floating P/L",
                    "Duration",
                    "Risk",
                    "",
                  ].map((h, i) => (
                    <th key={i} className={cn(th, i >= 3 && i <= 8 && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {desk.open.map((p) => {
                  const px = prices[p.symbol] ?? null;
                  const d = instrumentMeta(p.symbol).decimals;
                  const fl = px !== null ? pnlAt(p, px) + (p.manage?.banked ?? 0) : null;
                  const risk = px !== null ? riskFromHere(p, px) : null;
                  return (
                    <Fragment key={p.id}>
                      <tr>
                        <td className={td}>{p.id.slice(0, 8)}</td>
                        <td className={td}>
                          <Chip tone={p.side === 1 ? "up" : "down"}>{p.side === 1 ? "BUY" : "SELL"}</Chip>
                        </td>
                        <td className={cn(td, "font-sans")}>
                          {p.symbol}
                          {p.strategy && <div className="text-muted-foreground text-xs">{p.strategy}</div>}
                        </td>
                        <td className={cn(td, "text-right")}>{formatNumber(p.entry, d)}</td>
                        <td className={cn(td, "text-right")}>{px !== null ? formatNumber(px, d) : "—"}</td>
                        <td className={cn(td, "text-right")}>{p.lots.toFixed(2)}</td>
                        <td className={cn(td, "text-right", p.stop === null && "text-down")}>
                          {p.stop !== null ? formatNumber(p.stop, d) : "None"}
                        </td>
                        <td className={cn(td, "text-right")}>
                          <TpCell p={p} d={d} />
                        </td>
                        <td className={cn(td, "text-right", fl !== null && (fl >= 0 ? "text-up" : "text-down"))}>
                          {fl !== null ? money(fl) : "—"}
                        </td>
                        <td className={cn(td, "whitespace-nowrap")}>{dur(now - p.openedAt)}</td>
                        <td className={cn(td, "whitespace-nowrap")}>
                          {risk === null
                            ? p.stop === null
                              ? "No stop"
                              : "—"
                            : `${usd(risk)} · ${((risk / summary.equity) * 100).toFixed(2)}%`}
                        </td>
                        <td className={cn(td, "whitespace-nowrap")}>
                          <button
                            type="button"
                            onClick={() => openTradeDetail(p.id)}
                            className="mr-1.5 min-h-9 rounded-lg border px-3 font-sans text-[13px] pointer-coarse:min-h-10"
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            aria-expanded={open === p.id}
                            onClick={() => setOpen(open === p.id ? null : p.id)}
                            className="min-h-9 rounded-lg border px-3 font-sans text-[13px] pointer-coarse:min-h-10"
                          >
                            Manage
                          </button>
                        </td>
                      </tr>
                      {open === p.id && (
                        <tr>
                          <td colSpan={12} className="bg-muted/40 border-b p-3">
                            <Manage p={p} price={px} onDone={() => setOpen(null)} snap={instruments[p.symbol]} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Note>Stops and targets are checked on every live price while Isobar is open in a tab.</Note>
      </Panel>

      <Panel title="Closed today">
        {closedToday.length ? (
          <TableWrap>
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  {["Closed IST", "Ticket", "Side", "Lots", "Entry", "Exit", "Reason", "Result"].map((h, i) => (
                    <th key={h} className={cn(th, (i === 3 || i === 4 || i === 5 || i === 7) && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {closedToday.map((c) => {
                  const d = instrumentMeta(c.symbol).decimals;
                  return (
                    <tr key={c.id}>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>
                        {formatIstDay(c.closedAt)}, {formatIstTime(c.closedAt)}
                      </td>
                      <td className={td}>
                        <button
                          type="button"
                          className="text-primary min-h-9 font-mono hover:underline"
                          aria-label={`Details of trade ${c.id.slice(0, 8)}`}
                          onClick={() => openTradeDetail(c.id)}
                        >
                          {c.id.slice(0, 8)}
                        </button>
                      </td>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>
                        {c.side === 1 ? "BUY" : "SELL"} {c.symbol}
                      </td>
                      <td className={cn(td, "text-right")}>{c.lots.toFixed(2)}</td>
                      <td className={cn(td, "text-right")}>{formatNumber(c.entry, d)}</td>
                      <td className={cn(td, "text-right")}>{formatNumber(c.exit, d)}</td>
                      <td className={cn(td, "font-sans")}>{REASON[c.reason ?? "manual"]}</td>
                      <td className={cn(td, "text-right", c.pnl >= 0 ? "text-up" : "text-down")}>{money(c.pnl)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <Empty>Nothing closed today.</Empty>
        )}
      </Panel>
    </Page>
  );
}

function Manage({
  p,
  price,
  snap,
  onDone,
}: {
  p: Position;
  price: number | null;
  snap: Parameters<typeof executeClose>[1];
  onDone: () => void;
}) {
  const d = instrumentMeta(p.symbol).decimals;
  const [stop, setStop] = useState(p.stop !== null ? String(p.stop) : "");
  const [target, setTarget] = useState(p.target !== null ? String(p.target) : "");
  const [err, setErr] = useState<string | null>(null);
  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));
  const save = () => {
    const s = num(stop);
    const t = num(target);
    if ((s !== null && !Number.isFinite(s)) || (t !== null && !Number.isFinite(t)))
      return setErr("Enter numbers only.");
    const bad = price !== null ? validateLevels(p.side, price, s, t) : null;
    if (bad) return setErr(bad);
    if (s !== p.stop) logMod({ ticket: p.id.slice(0, 8), symbol: p.symbol, change: "Stop-loss", from: p.stop, to: s });
    if (t !== p.target)
      logMod({ ticket: p.id.slice(0, 8), symbol: p.symbol, change: "Take-profit", from: p.target, to: t });
    updatePaper(p.id, { stop: s, target: t });
    onDone();
  };
  return (
    <div className="flex flex-wrap items-end gap-3 font-sans">
      <div className="w-40">
        <Field label="Stop-loss">
          <input
            inputMode="decimal"
            className={inputCls}
            value={stop}
            onChange={(e) => setStop(e.target.value)}
            placeholder="None"
          />
        </Field>
      </div>
      <div className="w-40">
        <Field label="Take-profit">
          <input
            inputMode="decimal"
            className={inputCls}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="None"
          />
        </Field>
      </div>
      {price !== null && p.side * (price - p.entry) > 0 && (
        <button
          type="button"
          onClick={() => setStop(p.entry.toFixed(d))}
          className="min-h-10 rounded-lg border px-3 text-[13px]"
        >
          Stop to break-even
        </button>
      )}
      <button
        type="button"
        onClick={save}
        className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-[13px] font-medium"
      >
        Save
      </button>
      <button
        type="button"
        disabled={price === null}
        onClick={() => {
          const r = executeClose(p, snap, "manual");
          if (!r) setErr("No live price to close at.");
          else onDone();
        }}
        className="text-down border-down/40 min-h-10 rounded-lg border px-4 text-[13px] disabled:opacity-40"
      >
        Close at {price !== null ? formatNumber(price, d) : "—"}
      </button>
      {err && (
        <p role="alert" className="text-down m-0 w-full text-xs">
          {err}
        </p>
      )}
    </div>
  );
}

/** TP1, TP2 and TP3 stacked, each marked once price has reached it. The trade exits by its own target. */
function TpCell({ p, d }: { p: Position; d: number }) {
  const tps = tpsOf(p);
  if (!tps) return <span className="text-muted-foreground">—</span>;
  const hit = p.tpHit ?? 0;
  return (
    <ul className="m-0 grid list-none gap-0.5 p-0 whitespace-nowrap" data-testid="tp-levels">
      {tps.map((v, i) => (
        <li key={i} className={i < hit ? "text-up" : undefined}>
          <span className="text-muted-foreground font-sans text-xs">TP{i + 1} </span>
          {formatNumber(v, d)}
          {i < hit && <span className="sr-only"> (reached)</span>}
          {i < hit && <span aria-hidden> ✓</span>}
        </li>
      ))}
    </ul>
  );
}

const CHART_TFS: { id: AnyTf; label: string }[] = [
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "1h", label: "1H" },
];

/** Gold with every open trade drawn on it, beside the live list: manage them on the chart or from the list. */
function TradesChart({ ct }: { ct: ReturnType<typeof useChartTrades> }) {
  const [tf, setTf] = useState<AnyTf>("5m");
  const hist = useHistory("XAUUSD", tf);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,340px)] gap-6 @max-[1000px]:grid-cols-1">
      <Panel
        title="Gold, with your trades"
        right={<Seg label="Chart timeframe" value={tf} options={CHART_TFS} onChange={setTf} />}
      >
        {hist.candles.length ? (
          <CandleChart
            candles={hist.candles}
            decimals={2}
            seriesKey={`positions-${tf}`}
            onHover={() => {}}
            dimmed={false}
            heightClass="h-[420px] @max-[640px]:h-[320px]"
            label="Gold chart with the open trades' entry, stop-loss and take-profit lines"
            trades={ct}
            alertSymbol="XAUUSD"
          />
        ) : (
          <Loading label="Loading gold bars…" />
        )}
        <MoveConfirm ct={ct} />
      </Panel>
      <LiveTrades ct={ct} />
    </div>
  );
}
