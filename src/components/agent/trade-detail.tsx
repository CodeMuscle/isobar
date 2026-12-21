"use client";

import { useState, useSyncExternalStore } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Chip, Empty, Note } from "@/components/shell/page";
import { useMarketStream } from "@/hooks/market-stream";
import {
  archiveConversation,
  chatsStore,
  conversationForTrade,
  findTrade,
  newConversation,
  openTradeDetail,
  tradeDetail,
  tradeTitle,
} from "@/hooks/use-chats";
import { useDesk } from "@/hooks/use-desk";
import { useHistory } from "@/hooks/use-history";
import { useNow } from "@/hooks/use-now";
import { tradePath, type TradePath } from "@/lib/agent";
import type { ClosedTrade, Position } from "@/lib/desk";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { AgentGate, ChatThread, secondary } from "./chat-thread";

const money = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${formatNumber(Math.abs(v), 2)}`;
const REASON: Record<string, string> = {
  stop: "stop hit",
  target: "target hit",
  manual: "closed by hand",
  kill: "kill switch",
  rule: "sequence rule",
  import: "imported",
};
const dur = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 60
    ? `${m}m`
    : m < 1440
      ? `${Math.floor(m / 60)}h ${m % 60}m`
      : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
};

/** The trade detail dialog. Mounted once in the shell; opened with openTradeDetail(id). */
export function TradeDetailHost() {
  const id = useSyncExternalStore(tradeDetail.subscribe, tradeDetail.get, () => null);
  useDesk();
  const found = id ? findTrade(id) : null;
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && openTradeDetail(null)}>
      <DialogContent
        className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-6xl grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0"
        aria-describedby={undefined}
      >
        {found ? (
          <TradeDetail trade={found.trade} status={found.status} />
        ) : (
          <div className="p-6">
            <DialogTitle>Trade not found</DialogTitle>
            <Empty>This trade is no longer in the paper desk.</Empty>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function usePath(t: Position | ClosedTrade, closed: ClosedTrade | null, now: number) {
  const h15 = useHistory(t.symbol, "15m");
  const h1 = useHistory(t.symbol, "1h");
  for (const [h, tf, ms] of [
    [h15, "15m", 9e5],
    [h1, "1h", 36e5],
  ] as const) {
    const first = h.candles[0];
    if (!first || first.time * 1000 > t.openedAt) continue;
    const p = tradePath(
      {
        ...t,
        closedAt: closed?.closedAt,
        exit: closed?.exit,
        multiplier: instrumentMeta(t.symbol).lotMultiplier,
      },
      h.candles,
      tf,
      ms,
      now,
    );
    if (p) return { path: p, loading: false };
  }
  return { path: null, loading: h15.candles.length === 0 && h1.candles.length === 0 && !h15.error };
}

function TradeDetail({ trade, status }: { trade: Position | ClosedTrade; status: "open" | "closed" }) {
  const closed = status === "closed" ? (trade as ClosedTrade) : null;
  const stream = useMarketStream();
  const now = useNow();
  const meta = instrumentMeta(trade.symbol);
  const f = (v: number | null) => (v === null ? "None" : formatNumber(v, meta.decimals));
  const price = stream.instruments[trade.symbol]?.price ?? null;
  const floating =
    !closed && price !== null ? (price - trade.entry) * trade.side * trade.lots * meta.lotMultiplier : null;
  const result = closed ? closed.pnl : floating;
  const { path, loading } = usePath(trade, closed, now);
  const risk = trade.stop !== null ? Math.abs(trade.entry - trade.stop) : null;
  const reward = trade.target !== null ? Math.abs(trade.target - trade.entry) : null;
  const [chats] = chatsStore.use();
  const convos = chats.conversations
    .filter((c) => c.kind === "trade" && c.tradeId === trade.id && !c.archived)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const [convoId, setConvoId] = useState<string | null>(null);
  const activeId = convoId && convos.some((c) => c.id === convoId) ? convoId : (convos[0]?.id ?? null);

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-5 py-4 pr-12">
        <Chip tone={trade.side > 0 ? "up" : "down"}>{trade.side > 0 ? "BUY" : "SELL"}</Chip>
        <DialogTitle className="text-lg">
          {trade.symbol}{" "}
          <span className="num text-muted-foreground text-sm font-normal">{trade.lots.toFixed(2)} lot</span>
        </DialogTitle>
        <Chip tone={closed ? "muted" : "blue"}>{closed ? `Closed, ${REASON[closed.reason ?? "manual"]}` : "Open"}</Chip>
        <DialogDescription className="num w-full text-[13px] sm:w-auto">
          {f(trade.entry)} → {closed ? f(closed.exit) : price !== null ? `${f(price)} now` : "no live price"} ·{" "}
          {formatIstDay(trade.openedAt)} {formatIstTime(trade.openedAt)}
          {closed ? ` → ${formatIstTime(closed.closedAt)}` : ""} · {dur((closed?.closedAt ?? now) - trade.openedAt)}
        </DialogDescription>
        <b
          className={cn(
            "num ml-auto text-xl font-semibold",
            result === null ? "text-muted-foreground" : result >= 0 ? "text-up" : "text-down",
          )}
        >
          {result === null ? "—" : money(result)}
        </b>
      </header>
      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] overflow-y-auto max-lg:grid-cols-1">
        <div className="grid content-start gap-4 border-r px-5 py-4 max-lg:border-r-0 max-lg:border-b">
          <p className="m-0 text-[13px] leading-relaxed text-pretty">
            {trade.side > 0 ? "Bought" : "Sold"} {trade.lots.toFixed(2)} {trade.symbol} at{" "}
            <b className="num">{f(trade.entry)}</b>
            {trade.strategy ? ` on ${trade.strategy}` : ""}
            {trade.tf ? ` (${trade.tf})` : ""}, with a stop at <b className="num">{f(trade.stop)}</b> and a target at{" "}
            <b className="num">{f(trade.target)}</b>
            {risk && reward ? ` (${(reward / risk).toFixed(2)}R planned)` : ""}.{" "}
            {closed
              ? `It closed at ${f(closed.exit)}, ${REASON[closed.reason ?? "manual"]}, for ${money(closed.pnl)}.`
              : "It is still open."}
          </p>
          <dl className="m-0 grid grid-cols-3 gap-2 max-sm:grid-cols-2">
            <Fact
              label="Risk at entry"
              value={risk !== null ? `$${formatNumber(risk * trade.lots * meta.lotMultiplier, 2)}` : "No stop"}
              tone={risk === null ? "down" : undefined}
            />
            <Fact
              label="Peak profit"
              value={path ? money(path.peakProfit) : "—"}
              sub={path ? `at ${formatIstTime(path.best.time)}` : undefined}
              tone="up"
            />
            <Fact
              label="Deepest against"
              value={path ? money(path.maxAdverse) : "—"}
              sub={path ? `at ${formatIstTime(path.worst.time)}` : undefined}
              tone="down"
            />
            {closed && (
              <Fact
                label="Given back"
                value={path?.givenBack != null ? `$${formatNumber(path.givenBack, 2)}` : "—"}
                sub={path?.keptOfPeak != null ? `kept ${Math.round(path.keptOfPeak * 100)}% of the peak` : undefined}
                tone="amber"
              />
            )}
            <Fact
              label="Result in R"
              value={
                path?.resultR != null
                  ? `${path.resultR.toFixed(2)}R`
                  : closed && risk
                    ? `${(((closed.exit - trade.entry) * trade.side) / risk).toFixed(2)}R`
                    : "—"
              }
            />
            <Fact label="Best in R" value={path?.bestR != null ? `${path.bestR.toFixed(2)}R` : "—"} />
          </dl>
          {path ? <Travel t={trade} closed={closed} path={path} price={price} f={f} /> : null}
          <Note>
            {path
              ? `Peak and drawdown come from ${path.bars} ${path.tf} candles, so they are the bar highs and lows, not ticks.`
              : loading
                ? "Loading candles for the price path…"
                : "The candles here don't reach back to when this trade opened, so its peak and drawdown are unknown."}{" "}
            Changes to the stop or target after entry are not recorded.
          </Note>
        </div>
        <div className="flex min-h-[420px] min-w-0 flex-col max-lg:min-h-[480px]">
          <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2.5">
            <h3 className="m-0 text-sm font-medium">Ask about this trade</h3>
            {convos.length > 1 && (
              <select
                aria-label="Conversation about this trade"
                className="bg-background min-h-9 max-w-[180px] rounded-md border px-2 text-xs"
                value={activeId ?? ""}
                onChange={(e) => setConvoId(e.target.value)}
              >
                {convos.map((c, i) => (
                  <option key={c.id} value={c.id}>
                    {i === 0 ? "Latest" : `${formatIstDay(c.createdAt)} ${formatIstTime(c.createdAt)}`}
                  </option>
                ))}
              </select>
            )}
            {activeId && (
              <div className="ml-auto flex gap-1.5">
                <button
                  type="button"
                  className={cn(secondary, "min-h-9 px-3 text-xs")}
                  onClick={() => setConvoId(newConversation("trade", { tradeId: trade.id, title: tradeTitle(trade) }))}
                >
                  New conversation
                </button>
                <button
                  type="button"
                  className={cn(secondary, "min-h-9 px-3 text-xs")}
                  onClick={() => archiveConversation(activeId, true)}
                >
                  Archive
                </button>
              </div>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col px-0 py-0">
            <AgentGate>
              {(key, providers) =>
                activeId ? (
                  <ChatThread
                    key={activeId}
                    conversationId={activeId}
                    ownerKey={key}
                    providers={providers}
                    className="min-h-0 flex-1"
                    listClassName="max-h-[60dvh]"
                  />
                ) : (
                  <div className="grid content-start gap-3 p-5">
                    <p className="text-muted-foreground m-0 text-[13px]">
                      The agent reads this trade&apos;s record, how price moved while it was open and your similar
                      trades, then writes a summary. You can keep asking after that.
                    </p>
                    <button
                      type="button"
                      className="bg-primary text-primary-foreground min-h-10 justify-self-start rounded-lg px-4 text-sm font-medium"
                      onClick={() => setConvoId(conversationForTrade(trade.id, tradeTitle(trade)))}
                    >
                      Summarise this trade
                    </button>
                  </div>
                )
              }
            </AgentGate>
          </div>
        </div>
      </div>
    </>
  );
}

function Fact({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "up" | "down" | "amber";
}) {
  return (
    <div className="bg-background min-w-0 rounded-lg border px-3 py-2.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd
        className={cn(
          "num m-0 mt-1 text-[15px] font-medium",
          tone === "up" && "text-up",
          tone === "down" && "text-down",
          tone === "amber" && "text-amber",
        )}
      >
        {value}
      </dd>
      {sub && <div className="text-muted-foreground mt-0.5 text-xs">{sub}</div>}
    </div>
  );
}

/** A track from the worst to the best price, marking entry, stop, target and the exit or live price. */
function Travel({
  t,
  closed,
  path,
  price,
  f,
}: {
  t: Position;
  closed: ClosedTrade | null;
  path: TradePath;
  price: number | null;
  f: (v: number | null) => string;
}) {
  const now = closed ? closed.exit : price;
  const points = [path.worst.price, path.best.price, t.entry, ...(now !== null ? [now] : [])];
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  // Long trades read left to right as worse to better; shorts are flipped so "better" is still right.
  const pos = (v: number) => `${((t.side > 0 ? v - lo : hi - v) / span) * 100}%`;
  const marks = [
    { v: t.entry, label: `in ${f(t.entry)}`, cls: "bg-foreground" },
    ...(now !== null
      ? [
          {
            v: now,
            label: `${closed ? "out" : "now"} ${f(now)}`,
            cls: (now - t.entry) * t.side >= 0 ? "bg-up" : "bg-down",
          },
        ]
      : []),
  ];
  return (
    <figure className="m-0 grid gap-1.5" aria-label="How far the price travelled while the trade was open">
      <div className="bg-muted relative h-2 rounded-full">
        <div className="bg-down/60 absolute inset-y-0 left-0 rounded-l-full" style={{ width: pos(t.entry) }} />
        <div className="bg-up/60 absolute inset-y-0 right-0 rounded-r-full" style={{ left: pos(t.entry) }} />
        {marks.map((m) => (
          <span
            key={m.label}
            className={cn(
              "absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--card)]",
              m.cls,
            )}
            style={{ left: pos(m.v) }}
          />
        ))}
      </div>
      <figcaption className="num text-muted-foreground flex flex-wrap justify-between gap-x-3 text-xs">
        <span>worst {f(path.worst.price)}</span>
        {marks.map((m) => (
          <span key={m.label}>{m.label}</span>
        ))}
        <span>best {f(path.best.price)}</span>
      </figcaption>
    </figure>
  );
}
