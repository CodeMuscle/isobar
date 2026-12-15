"use client";

import { PAPER_LOTS, SEQUENCE_MAX } from "@/lib/sequence";
import Link from "next/link";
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
  StatGrid,
  TableWrap,
  td,
  th,
  Toggle,
} from "@/components/shell/page";
import { StatusChip } from "@/components/dashboard/status-chip";
import {
  alertsStore,
  BOT_TFS,
  botStore,
  execStore,
  guardStateStore,
  guardStore,
  logBot,
  useAccount,
  type Bot,
} from "@/hooks/use-account";
import { useCalendar } from "@/hooks/use-calendar";
import { useLive } from "@/hooks/use-history";
import { entryBlock, guardChecks } from "@/lib/account";
import { formatNumber, signed } from "@/lib/format";
import { useMt5 } from "@/hooks/use-mt5";
import { useOwnerKey } from "@/hooks/use-owner";
import { STRATEGY_NAMES } from "@/lib/strategies";
import { formatIstDay, formatIstTime, splitDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

const TF_LABEL: Record<Bot["tf"], string> = { "5m": "5m", "15m": "15m", "1h": "1H" };
const LEVEL = { info: ["Info", "muted"], warn: ["Warning", "amber"], error: ["Error", "down"] } as const;
const money = (v: number) => signed(v, 2, "$");
const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)}`;
const btn = "min-h-10 rounded-[10px] border px-4 text-sm disabled:opacity-40";

export function AlgoBot() {
  const { summary, settings, now } = useAccount();
  const [bot, setBot] = botStore.use();
  const [guard] = guardStore.use();
  const [gs] = guardStateStore.use();
  const [alerts] = alertsStore.use();
  const [exec] = execStore.use();
  const mt5 = useMt5({ enabled: Boolean(useOwnerKey()) });
  const cal = useCalendar();
  const live = useLive("XAUUSD");
  const [lvl, setLvl] = useState<"all" | "info" | "warn" | "error">("all");

  const set = (status: Bot["status"], msg: string) => {
    setBot((b) => ({ ...b, status, since: status === "running" && b.status === "running" ? b.since : now }));
    logBot("info", msg);
  };
  const ran = bot.status === "running" && bot.since ? splitDuration(now - bot.since) : null;
  const checks = guardChecks(
    summary,
    guard,
    gs,
    live.snap?.spread ?? null,
    cal.data?.events ?? [],
    now,
    (v) => `$${formatNumber(v, 2)}`,
  );
  const block = gs.stopped ? "Automated trading is stopped in the risk guard" : entryBlock(checks, gs);
  const lastSignal = alerts.items.find((a) => a.type === "buy" || a.type === "sell");
  const lastOrder = exec.orders.find((o) => o.status === "filled");
  const lastError = bot.log.find((l) => l.level === "error");
  const logs = bot.log.filter((l) => lvl === "all" || l.level === lvl);
  const all = bot.strategies.length === 0;
  const toggleStrategy = (s: string) =>
    setBot((b) => {
      const cur = b.strategies.length ? b.strategies : [...STRATEGY_NAMES];
      const next = cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s];
      return { ...b, strategies: next.length === STRATEGY_NAMES.length ? [] : next };
    });

  return (
    <Page>
      <PageHeader
        title="Algo bot monitor"
        subtitle="XAUUSD bot · runs in this browser on live prices"
        chip={<StatusChip state={live.state} label={live.state === "live" ? live.snap?.source : undefined} />}
      />
      <PaperNotice>
        The bot runs in this browser while Isobar is open, on live prices, and trades the paper account only. It never
        sends orders to MT5 or a broker. If you have several tabs open, one of them runs it.
      </PaperNotice>
      <StatGrid>
        <Stat
          label="Bot status"
          value={bot.status === "running" ? "Running" : bot.status === "paused" ? "Paused" : "Stopped"}
          tone={bot.status === "running" ? "up" : bot.status === "paused" ? "amber" : "down"}
          sub={
            ran
              ? `Running for ${ran.days ? `${ran.days}d ` : ""}${ran.hours}h ${ran.minutes}m`
              : bot.since
                ? `Since ${when(bot.since)} IST`
                : "Not started yet"
          }
        />
        <Stat
          label="MT5 bridge"
          value={mt5.data?.connected ? "Connected" : mt5.data?.linked ? "Not reporting" : "Not set up"}
          tone={mt5.data?.connected ? "up" : "amber"}
          sub={
            mt5.data?.connected
              ? `Read-only · ${mt5.data.state?.account.login} · the bot trades paper only`
              : "Read-only when set up; the bot trades paper only"
          }
        />
        <Stat
          label="Price feed"
          value={live.state === "live" ? "Online" : live.state === "closed" ? "Market closed" : "Offline"}
          tone={live.state === "live" ? "up" : "amber"}
          sub={live.snap?.source ? `${live.snap.source} · XAUUSD` : "Waiting for the stream"}
        />
        <Stat
          label="Automatic trading"
          value={bot.autoTrade ? "Enabled" : "Alerts only"}
          tone={bot.autoTrade ? "up" : undefined}
          sub={bot.autoTrade ? "The bot may open paper trades" : "Signals raise alerts; no trades"}
        />
      </StatGrid>

      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
        <Panel title="Controls">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={cn(btn, "bg-up/15 border-up/40 text-up")}
              disabled={bot.status === "running"}
              onClick={() =>
                set(
                  "running",
                  `Bot started on ${all ? "all strategies" : `${bot.strategies.length} strategies`}, ${TF_LABEL[bot.tf]}`,
                )
              }
            >
              Start bot
            </button>
            <button
              type="button"
              className={btn}
              disabled={bot.status !== "running"}
              onClick={() => set("paused", "Bot paused")}
            >
              Pause bot
            </button>
            <button
              type="button"
              className={cn(btn, "text-down")}
              disabled={bot.status === "stopped"}
              onClick={() => set("stopped", "Bot stopped")}
            >
              Stop bot
            </button>
            <button
              type="button"
              className={btn}
              onClick={() => {
                setBot((b) => ({ ...b, status: "running", since: now, seen: [] }));
                logBot("info", "Bot restarted; setups already on the chart will not be traded");
              }}
            >
              Restart bot
            </button>
          </div>
          <h3 className="text-muted-foreground mt-5 mb-2 text-xs font-medium">
            Strategies the bot may trade {all && "· all"}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {STRATEGY_NAMES.map((s) => {
              const on = all || bot.strategies.includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleStrategy(s)}
                  className={cn(
                    "min-h-8 rounded-full border px-3 text-xs pointer-coarse:min-h-10",
                    on ? "border-primary/50 bg-primary/10" : "text-muted-foreground",
                  )}
                >
                  {s}
                </button>
              );
            })}
          </div>
          <div className="mt-5 grid grid-cols-2 gap-4 @max-[480px]:grid-cols-1">
            <div className="grid gap-1.5 text-[13px]">
              <span>Timeframe</span>
              <Seg
                label="Bot timeframe"
                value={bot.tf}
                onChange={(tf) => setBot((b) => ({ ...b, tf }))}
                options={BOT_TFS.map((t) => ({ id: t, label: TF_LABEL[t] }))}
              />
            </div>
            <div className="grid gap-1.5 text-[13px]">
              <span>Confirmations needed to trade</span>
              <Seg
                label="Confirmations"
                value={String(bot.minConfirm)}
                onChange={(v) => setBot((b) => ({ ...b, minConfirm: Number(v) }))}
                options={["0", "1", "2", "3", "4"].map((v) => ({ id: v, label: v }))}
              />
            </div>
          </div>
          <div className="mt-3">
            <Toggle
              checked={bot.autoTrade}
              onChange={(v) => setBot((b) => ({ ...b, autoTrade: v }))}
              label="Open paper trades automatically when a setup appears"
            />
          </div>
          <dl className="num m-0 mt-3 grid grid-cols-3 gap-3 border-t pt-3 text-xs">
            <div>
              <dt className="text-muted-foreground">Trades today</dt>
              <dd className="m-0 mt-0.5 text-base" title={summary.sequence.detail}>
                {summary.tradesToday} of {Math.min(settings.maxTrades, SEQUENCE_MAX)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Lot size</dt>
              <dd className="m-0 mt-0.5 text-base">{PAPER_LOTS.toFixed(2)} lot</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Target</dt>
              <dd className="m-0 mt-0.5 text-base">1 : {settings.targetRR}</dd>
            </div>
          </dl>
          <Note>
            Risk and the daily trade cap are set in{" "}
            <Link href="/risk-sizing" className="text-primary hover:underline">
              Risk &amp; sizing
            </Link>
            ; loss limits in{" "}
            <Link href="/risk-guard" className="text-primary hover:underline">
              Risk guard
            </Link>
            .
          </Note>
        </Panel>
        <Panel title="Activity">
          <dl className="m-0 grid gap-3 text-[13px]">
            <div>
              <dt className="text-muted-foreground text-xs">Last signal</dt>
              <dd className="m-0 mt-0.5">{lastSignal ? lastSignal.message : "None yet"}</dd>
              {lastSignal && <dd className="text-muted-foreground m-0 text-xs">{when(lastSignal.time)} IST</dd>}
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Last order</dt>
              <dd className="num m-0 mt-0.5">
                {lastOrder
                  ? `${lastOrder.kind === "open" ? (lastOrder.side === 1 ? "BUY" : "SELL") : "CLOSE"} ${lastOrder.lots.toFixed(2)} ${lastOrder.symbol} at ${formatNumber(lastOrder.fill ?? 0, 2)}`
                  : "None yet"}
              </dd>
              {lastOrder && <dd className="text-muted-foreground m-0 text-xs">{when(lastOrder.time)} IST</dd>}
            </div>
          </dl>
          <p
            className={cn(
              "m-0 mt-4 rounded-[10px] px-3 py-2 text-[13px]",
              block ? "bg-down/10 text-down" : "bg-up/10 text-up",
            )}
          >
            {block ? `New entries are blocked: ${block}.` : "The risk guard allows new entries right now."}
          </p>
          <p className="text-muted-foreground m-0 mt-3 text-xs">
            {lastError ? `Last error ${when(lastError.time)} IST: ${lastError.msg}` : "No errors logged."}
          </p>
          <Note>
            Day P/L {money(summary.bookedToday + summary.floating)} · {summary.openCount} open.
          </Note>
        </Panel>
      </div>

      <Panel
        title="Bot log"
        right={
          <Seg
            label="Level"
            value={lvl}
            onChange={setLvl}
            options={[
              { id: "all", label: "All" },
              { id: "info", label: "Info" },
              { id: "warn", label: "Warnings" },
              { id: "error", label: "Errors" },
            ]}
          />
        }
      >
        {logs.length ? (
          <TableWrap>
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>Time IST</th>
                  <th className={th}>Level</th>
                  <th className={th}>Message</th>
                </tr>
              </thead>
              <tbody>
                {logs.slice(0, 80).map((l, i) => (
                  <tr key={`${l.time}-${i}`}>
                    <td className={cn(td, "whitespace-nowrap")}>{when(l.time)}</td>
                    <td className={td}>
                      <Chip tone={LEVEL[l.level][1]}>{LEVEL[l.level][0]}</Chip>
                    </td>
                    <td className={td}>{l.msg}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <Empty>Nothing logged yet. Start the bot to see its decisions here.</Empty>
        )}
        {bot.log.length > 0 && (
          <button
            type="button"
            onClick={() => setBot((b) => ({ ...b, log: [] }))}
            className="text-muted-foreground mt-3 min-h-9 text-xs hover:underline"
          >
            Clear log
          </button>
        )}
      </Panel>
    </Page>
  );
}
