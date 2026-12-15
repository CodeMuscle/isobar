"use client";

import { useState } from "react";
import {
  Chip,
  Empty,
  Note,
  Page,
  PageHeader,
  PaperNotice,
  Panel,
  Seg,
  Stat,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { execStore, guardStore, useAccount, type Order } from "@/hooks/use-account";
import { useCalendar } from "@/hooks/use-calendar";
import { rolloverStart } from "@/lib/analysis";
import { formatNumber } from "@/lib/format";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)}`;
/** Positive = a worse price than requested. */
const slip = (o: Order) =>
  o.fill === null || o.requested === null ? null : (o.fill - o.requested) * (o.kind === "open" ? o.side : -o.side);
const sl = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${formatNumber(Math.abs(v), 2)}`;

export function Execution() {
  const { now } = useAccount();
  const [ex] = execStore.use();
  const [guard] = guardStore.use();
  const cal = useCalendar();
  const [range, setRange] = useState<"today" | "7d" | "all">("today");
  const [status, setStatus] = useState<"all" | "filled" | "rejected">("all");
  const [problems, setProblems] = useState<string[] | null>(null);

  const from = range === "today" ? rolloverStart(now) : range === "7d" ? now - 7 * 864e5 : 0;
  const orders = ex.orders.filter((o) => o.time >= from);
  const filled = orders.filter((o) => o.status === "filled");
  const rejected = orders.filter((o) => o.status === "rejected");
  const gold = filled.filter((o) => o.symbol === "XAUUSD");
  const slips = gold.map(slip).filter((v): v is number => v !== null);
  const ages = filled.map((o) => o.quoteAgeMs).filter((v): v is number => v !== null);
  const spreads = gold.map((o) => o.spread).filter((v): v is number => v !== null);
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const worse = slips.filter((v) => v > 0.005).length;
  const rows = orders.filter((o) => status === "all" || o.status === status);
  const mods = ex.mods.filter((m) => m.time >= from);

  const find = () => {
    const out: string[] = [];
    if (rejected.length)
      out.push(
        `${rejected.length} rejected order${rejected.length === 1 ? "" : "s"}: ${[...new Set(rejected.map((o) => o.note))].join("; ")}.`,
      );
    const stale = filled.filter((o) => (o.quoteAgeMs ?? 0) > 3000);
    if (stale.length)
      out.push(
        `${stale.length} fill${stale.length === 1 ? "" : "s"} used a quote more than 3 seconds old. The feed may have been slow.`,
      );
    const big = gold.filter((o) => (slip(o) ?? 0) > 0.3);
    if (big.length)
      out.push(
        `${big.length} gold fill${big.length === 1 ? "" : "s"} were more than $0.30 worse than requested; the signal price had moved on before the order.`,
      );
    const wide = gold.filter((o) => (o.spread ?? 0) > guard.spreadLimit);
    if (wide.length)
      out.push(
        `${wide.length} gold fill${wide.length === 1 ? "" : "s"} happened with the spread above your $${guard.spreadLimit} limit.`,
      );
    const news = (cal.data?.events ?? []).filter((e) => e.impact === "high" && e.currency === "USD");
    const nearNews = filled.filter((o) => news.some((e) => Math.abs(o.time - e.time) < 15 * 60_000));
    if (nearNews.length)
      out.push(`${nearNews.length} fill${nearNews.length === 1 ? "" : "s"} within 15 minutes of high-impact US data.`);
    const stops = filled.filter((o) => o.kind === "close" && o.note === "Stop-loss");
    const stopSlip = stops.map(slip).filter((v): v is number => v !== null && v > 0);
    if (stopSlip.length)
      out.push(`${stopSlip.length} stop-loss exit${stopSlip.length === 1 ? "" : "s"} filled past the stop price.`);
    setProblems(out.length ? out : ["No problems found in this range."]);
  };

  const maxAbs = Math.max(0.05, ...slips.map(Math.abs));
  const recentGold = gold.slice(0, 40).reverse();

  return (
    <Page>
      <PageHeader title="Execution monitor" subtitle="Order quality · paper fills at live prices" />
      <PaperNotice>
        Fills are simulated at the live price when the order goes in, so there is no broker latency. Slippage here is
        the gap between the price a signal or form asked for and the live fill.
      </PaperNotice>
      <div className="flex flex-wrap items-center gap-3">
        <Seg
          label="Range"
          value={range}
          onChange={setRange}
          options={[
            { id: "today", label: "Today" },
            { id: "7d", label: "7 days" },
            { id: "all", label: "All" },
          ]}
        />
        <span className="text-muted-foreground text-xs">
          Slippage and spread are XAUUSD, in $ per ounce. Positive slippage means a worse price than requested.
        </span>
      </div>
      <div className="grid grid-cols-6 gap-3 @max-[1200px]:grid-cols-3 @max-[560px]:grid-cols-2">
        <Stat label="Orders" value={orders.length} sub={`${filled.length} filled`} />
        <Stat
          label="Quote age"
          value={ages.length ? `${Math.round(avg(ages)!)} ms` : "—"}
          sub={ages.length ? `Oldest ${Math.round(Math.max(...ages))} ms` : "Age of the price used"}
        />
        <Stat
          label="Average slippage"
          value={slips.length ? sl(avg(slips)!) : "—"}
          sub={`${slips.length} gold fills`}
        />
        <Stat
          label="Worst slippage"
          value={slips.length ? sl(Math.max(...slips)) : "—"}
          tone={slips.length && Math.max(...slips) > 0.3 ? "down" : undefined}
          sub={`${worse} fill${worse === 1 ? "" : "s"} worse than asked`}
        />
        <Stat
          label="Spread at execution"
          value={spreads.length ? `$${formatNumber(avg(spreads)!, 2)}` : "—"}
          sub="Average on gold"
        />
        <Stat
          label="Rejected"
          value={rejected.length}
          tone={rejected.length ? "amber" : undefined}
          sub={orders.length ? `${((rejected.length / orders.length) * 100).toFixed(1)}% of orders` : "None"}
        />
      </div>

      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
        <Panel title="Slippage per order · gold">
          {recentGold.length ? (
            <div className="relative h-[200px] border-b">
              <div className="border-muted-foreground/50 absolute top-1/2 right-0 left-0 border-t" />
              <div className="absolute inset-0 flex items-center gap-[2px]">
                {recentGold.map((o) => {
                  const v = slip(o) ?? 0;
                  const h = (Math.abs(v) / maxAbs) * 50;
                  return (
                    <div key={o.id} className="relative h-full flex-1" title={`${when(o.time)} · ${sl(v)}`}>
                      <div
                        className={cn(
                          "absolute right-0 left-0 rounded-[1px]",
                          v <= 0 ? "bg-up" : v <= 0.3 ? "bg-amber" : "bg-down",
                        )}
                        style={
                          v >= 0 ? { bottom: "50%", height: `${Math.max(h, 0.6)}%` } : { top: "50%", height: `${h}%` }
                        }
                      />
                    </div>
                  );
                })}
              </div>
              <span className="text-muted-foreground absolute top-0 left-0 text-[10px]">
                worse +{sl(maxAbs).slice(1)}
              </span>
              <span className="text-muted-foreground absolute bottom-0 left-0 text-[10px]">better</span>
            </div>
          ) : (
            <Empty>No gold fills in this range.</Empty>
          )}
          <Note>Green filled at or better than requested. Amber a little worse. Red worse by more than $0.30.</Note>
        </Panel>
        <Panel
          title="Execution problems"
          right={
            <button
              type="button"
              onClick={find}
              className="bg-primary text-primary-foreground min-h-10 rounded-[10px] px-4 text-sm font-medium"
            >
              Find problems
            </button>
          }
        >
          {problems ? (
            <ul className="m-0 grid gap-1.5 pl-4 text-[13px]">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground m-0 text-[13px]">
              Checks rejections, stale quotes, slippage, fills around news, spread at fill time and stops, for the range
              above.
            </p>
          )}
        </Panel>
      </div>

      <Panel
        title="Orders"
        right={
          <Seg
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { id: "all", label: "All" },
              { id: "filled", label: "Filled" },
              { id: "rejected", label: "Rejected" },
            ]}
          />
        }
      >
        {rows.length ? (
          <TableWrap>
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  {[
                    "Time IST",
                    "Ticket",
                    "Order",
                    "Lots",
                    "Requested",
                    "Fill",
                    "Slippage",
                    "Spread",
                    "Quote age",
                    "Status",
                    "Note",
                  ].map((h, i) => (
                    <th key={h} className={cn(th, i >= 3 && i <= 8 && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 150).map((o) => {
                  const s = slip(o);
                  return (
                    <tr key={o.id}>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>{when(o.time)}</td>
                      <td className={td}>{o.ticket}</td>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>
                        {o.side === 1 ? "BUY" : "SELL"} {o.symbol}
                        {o.kind === "close" ? " close" : ""}
                      </td>
                      <td className={cn(td, "text-right")}>{o.lots.toFixed(2)}</td>
                      <td className={cn(td, "text-right")}>
                        {o.requested !== null ? formatNumber(o.requested, 2) : "—"}
                      </td>
                      <td className={cn(td, "text-right")}>{o.fill !== null ? formatNumber(o.fill, 2) : "—"}</td>
                      <td
                        className={cn(
                          td,
                          "text-right",
                          s !== null && s > 0.3 && "text-down",
                          s !== null && s <= 0 && "text-up",
                        )}
                      >
                        {s !== null ? sl(s) : "—"}
                      </td>
                      <td className={cn(td, "text-right")}>{o.spread !== null ? formatNumber(o.spread, 2) : "—"}</td>
                      <td className={cn(td, "text-right")}>
                        {o.quoteAgeMs !== null ? `${Math.round(o.quoteAgeMs)} ms` : "—"}
                      </td>
                      <td className={td}>
                        <Chip tone={o.status === "filled" ? "up" : "down"}>
                          {o.status === "filled" ? "Filled" : "Rejected"}
                        </Chip>
                      </td>
                      <td className={cn(td, "font-sans")}>{o.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <Empty>No orders in this range.</Empty>
        )}
      </Panel>

      <Panel title="Stop-loss and take-profit changes">
        {mods.length ? (
          <TableWrap>
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  {["Time IST", "Ticket", "Symbol", "Change", "From", "To"].map((h, i) => (
                    <th key={h} className={cn(th, i >= 4 && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {mods.slice(0, 100).map((m, i) => (
                  <tr key={`${m.time}-${i}`}>
                    <td className={cn(td, "font-sans whitespace-nowrap")}>{when(m.time)}</td>
                    <td className={td}>{m.ticket}</td>
                    <td className={cn(td, "font-sans")}>{m.symbol}</td>
                    <td className={cn(td, "font-sans")}>{m.change}</td>
                    <td className={cn(td, "text-right")}>{m.from !== null ? formatNumber(m.from, 2) : "None"}</td>
                    <td className={cn(td, "text-right")}>{m.to !== null ? formatNumber(m.to, 2) : "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <Empty>No changes in this range.</Empty>
        )}
      </Panel>
    </Page>
  );
}
