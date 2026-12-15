"use client";

import Link from "next/link";
import { Chip, Empty, Panel, TableWrap, td, th } from "@/components/shell/page";
import { useMt5 } from "@/hooks/use-mt5";
import { useOwnerKey } from "@/hooks/use-owner";
import { formatNumber, signed } from "@/lib/format";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)}`;

/** Your real MT5 account as the read-only bridge last reported it. Shows nothing until the bridge is set up. */
export function Mt5Account() {
  const key = useOwnerKey();
  const m = useMt5({ enabled: Boolean(key) });
  const d = m.data;
  if (!key || !d?.linked) return null;
  const s = d.state;
  const acc = s?.account;
  return (
    <Panel
      title="MT5 account · read-only"
      right={d.connected ? <Chip tone="up">Live from MT5</Chip> : <Chip tone="amber">Not reporting</Chip>}
    >
      {!s || !acc ? (
        <Empty>
          The bridge is set up but MT5 hasn&apos;t reported yet. Check the EA on your terminal (see{" "}
          <Link className="text-primary hover:underline" href="/settings">
            Sync &amp; connections
          </Link>
          ).
        </Empty>
      ) : (
        <>
          <p className="m-0 text-[13px]">
            <b>
              {acc.login} · {acc.server}
            </b>{" "}
            <span className="text-muted-foreground">
              Balance {formatNumber(acc.balance, 2)} {acc.currency} · equity {formatNumber(acc.equity, 2)} · floating{" "}
              <span className={acc.profit >= 0 ? "text-up" : "text-down"}>{signed(acc.profit, 2)}</span> · free margin{" "}
              {formatNumber(acc.freeMargin, 2)}
            </span>
          </p>
          <p className="text-muted-foreground m-0 mt-1 text-xs">
            {d.connected ? "Updated" : "Last report"} {when(s.at)} IST. Isobar only reads this account; it can&apos;t
            trade on it.
          </p>
          {s.positions.length > 0 && (
            <ul className="m-0 mt-3 hidden list-none gap-2 p-0 @max-[640px]:grid">
              {s.positions.map((p) => (
                <li key={p.ticket} className="rounded-[10px] border p-3 text-[13px]">
                  <div className="flex items-center gap-2">
                    <b className="font-medium">{p.symbol}</b>
                    <span className={p.type === "buy" ? "text-up" : "text-down"}>
                      {p.type === "buy" ? "Buy" : "Sell"} {p.volume}
                    </span>
                    <span className={cn("num ml-auto", p.profit + p.swap >= 0 ? "text-up" : "text-down")}>
                      {signed(p.profit + p.swap, 2)}
                    </span>
                  </div>
                  <div className="text-muted-foreground num mt-1 text-xs">
                    {p.priceOpen} → {p.priceCurrent} · stop {p.sl || "—"} · target {p.tp || "—"}
                  </div>
                  <div className="text-muted-foreground mt-0.5 text-xs">Opened {when(p.time)} IST</div>
                </li>
              ))}
            </ul>
          )}
          {s.positions.length ? (
            <TableWrap className="mt-3 @max-[640px]:hidden">
              <table className="w-full min-w-[760px] border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Symbol</th>
                    <th className={th}>Side</th>
                    <th className={th}>Lots</th>
                    <th className={th}>Open price</th>
                    <th className={th}>Now</th>
                    <th className={th}>Stop</th>
                    <th className={th}>Target</th>
                    <th className={th}>Profit</th>
                    <th className={th}>Opened (IST)</th>
                  </tr>
                </thead>
                <tbody>
                  {s.positions.map((p) => (
                    <tr key={p.ticket}>
                      <td className={cn(td, "font-medium")}>{p.symbol}</td>
                      <td className={cn(td, p.type === "buy" ? "text-up" : "text-down")}>
                        {p.type === "buy" ? "Buy" : "Sell"}
                      </td>
                      <td className={cn(td, "font-mono")}>{p.volume}</td>
                      <td className={cn(td, "font-mono")}>{p.priceOpen}</td>
                      <td className={cn(td, "font-mono")}>{p.priceCurrent}</td>
                      <td className={cn(td, "font-mono")}>{p.sl || "—"}</td>
                      <td className={cn(td, "font-mono")}>{p.tp || "—"}</td>
                      <td className={cn(td, "font-mono", p.profit + p.swap >= 0 ? "text-up" : "text-down")}>
                        {signed(p.profit + p.swap, 2)}
                      </td>
                      <td className={cn(td, "whitespace-nowrap")}>{when(p.time)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <Empty>No open positions on MT5.</Empty>
          )}
        </>
      )}
      {m.error && <p className="text-down m-0 mt-2 text-xs">{m.error}</p>}
    </Panel>
  );
}
