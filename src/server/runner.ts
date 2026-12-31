import "server-only";
import { formatIstTime } from "@/lib/time";
import { DRIFT_EVERY_MS } from "@/lib/drift";
import { summaryDue } from "@/lib/weekly";
import type { NotifyEvent } from "@/lib/notify";
import {
  applyConfig,
  EMPTY_STATE,
  serverStateSchema,
  serverTick,
  type RunnerConfig,
  type ServerAlert,
  type ServerState,
} from "@/lib/server-runner";
import { getCalendar } from "./calendar/service";
import { hub } from "./hub";
import { kv, type Kv } from "./kv";
import { logger } from "./log";
import { notify } from "./notify";
import { keepLiveBars, readReport } from "./review";

const log = logger("runner");
const VER = "isobar:runner:ver";
const DATA = "isobar:runner:state";
const TTL = 400 * 86400;

export async function loadState(store: Kv): Promise<{ version: number; state: ServerState }> {
  const [v, raw] = await store.mget([VER, DATA]);
  const version = Number(v ?? 0);
  if (!raw) return { version, state: EMPTY_STATE };
  const parsed = serverStateSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    log.warn("stored runner state didn't parse; starting fresh");
    return { version, state: EMPTY_STATE };
  }
  return { version, state: parsed.data };
}

/** Read, change and write back, retrying if another writer got there first. */
async function update(store: Kv, fn: (s: ServerState) => Promise<ServerState> | ServerState) {
  for (let i = 0; i < 4; i++) {
    const { version, state } = await loadState(store);
    const next = await fn(state);
    const r = await store.casWrite(VER, DATA, version, JSON.stringify(next), TTL, Date.now());
    if (r.ok) return { prev: state, next };
  }
  throw new Error("The runner state kept changing under this write; try again");
}

export async function saveConfig(cfg: RunnerConfig) {
  const store = kv();
  if (!store) throw new Error("No server store");
  return (await update(store, (s) => applyConfig(s, cfg))).next;
}

const META: Record<ServerAlert["type"], Pick<NotifyEvent, "category" | "severity" | "title">> = {
  entry: { category: "lifecycle", severity: "info", title: "Entry executed" },
  stop: { category: "lifecycle", severity: "info", title: "Stop-loss hit" },
  target: { category: "lifecycle", severity: "info", title: "Take-profit hit" },
  manage: { category: "lifecycle", severity: "info", title: "Plan trade managed" },
  tp: { category: "lifecycle", severity: "info", title: "TP level reached" },
  skip: { category: "lifecycle", severity: "warning", title: "Setup skipped" },
  dayloss: { category: "lifecycle", severity: "warning", title: "Risk limit reached" },
  exec: { category: "execution", severity: "critical", title: "Trade not executed" },
  drift: { category: "execution", severity: "warning", title: "Strategy behind its backtest" },
  summary: { category: "lifecycle", severity: "info", title: "Weekly summary" },
};

/**
 * Starts the server runner afresh: no trades, lock, signals, log or alerts, and no settings until a browser sends
 * them again. The 4H bars it has collected and its tick count stay.
 */
export async function resetState() {
  const store = kv();
  if (!store) throw new Error("No server store");
  return (
    await update(store, (s) => ({
      ...EMPTY_STATE,
      h4: s.h4,
      ticks: s.ticks,
      lastTick: s.lastTick,
      lockClearedAt: Date.now(),
    }))
  ).next;
}

/** One pass of the server runner: fresh gold bars in, trades and alerts out. */
export async function runTick(now = Date.now()) {
  const store = kv();
  if (!store) throw new Error("No server store");
  const { state: peek } = await loadState(store);
  const tf = peek.config?.tf ?? "15m";
  const h = hub();
  // The desk plans read 15M, 1H, 4H and daily bars, and keep out of the big US releases.
  const [b5, bTf, d1, m15, h1, h4, cal] = await Promise.all([
    h.getCandles("XAUUSD", "5m"),
    tf === "5m" ? null : h.getCandles("XAUUSD", tf),
    h.getCandles("XAUUSD", "1d"),
    h.getCandles("XAUUSD", "15m"),
    h.getCandles("XAUUSD", "1h"),
    h.getCandles("XAUUSD", "4h"),
    getCalendar().catch(() => null),
  ]);
  // Live results are compared with the latest strategy review at most every few hours: the report is large.
  const due = now - (peek.driftCheckedAt ?? 0) >= DRIFT_EVERY_MS || summaryDue(now, peek.summaryWeek ?? 0) !== null;
  const review = due ? await readReport(store).catch(() => undefined) : undefined;
  const bars5 = b5.candles ?? [];
  const barsTf = bTf ? (bTf.candles ?? []) : bars5;
  const daily = d1.candles ?? [];
  const prev = daily.length >= 2 ? daily[daily.length - 2] : null;
  const { prev: before, next } = await update(store, (s) =>
    serverTick(s, {
      now,
      bars5,
      barsTf,
      prevDay: prev ? { high: prev.high, low: prev.low } : null,
      plans: {
        m15: m15.candles ?? [],
        h1: h1.candles ?? [],
        h4: h4.candles ?? [],
        d1: daily,
        events: cal?.events ?? [],
      },
      ...(review !== undefined ? { review } : {}),
    }),
  );

  // Keep the closed 5M bars for the daily strategy review's history (about once an hour). Never blocks trading.
  await keepLiveBars(store, b5.stale ? [] : bars5, now).catch((e) =>
    log.warn("history top-up failed", { error: e instanceof Error ? e.message : String(e) }),
  );

  // New alerts go to Telegram, under the owner's choices from the Alert center.
  const sent = new Set(before.alerts.map((a) => a.id));
  const tg = next.config?.telegram;
  const fresh = next.alerts.filter((a) => !sent.has(a.id));
  if (tg?.on)
    for (const a of fresh.slice(0, 5)) {
      const m = META[a.type];
      if (tg.cats && !tg.cats.includes(m.category)) continue;
      if (
        tg.min &&
        ["info", "warning", "critical"].indexOf(m.severity) < ["info", "warning", "critical"].indexOf(tg.min)
      )
        continue;
      await notify(
        {
          ...m,
          // The weekly summary is already labelled lines; everything else is one event.
          fields:
            a.type === "summary"
              ? a.message
                  .split("\n")
                  .slice(0, 12)
                  .map((l): [string, string] => {
                    const i = l.indexOf(": ");
                    return [l.slice(0, i).slice(0, 40), l.slice(i + 2).slice(0, 300)];
                  })
              : [
                  ["Event", a.message.slice(0, 300)],
                  ["Source", "Server runner"],
                ],
          time: a.time,
          key: `srv:${a.id}`,
        },
        { ownerChose: true },
      );
    }
  return {
    ok: true,
    on: next.config?.on ?? false,
    open: next.own.open.length,
    opened: fresh.filter((a) => a.type === "entry").length,
    closed: fresh.filter((a) => a.type === "stop" || a.type === "target" || a.id.startsWith("close:")).length,
    bars: bars5.length,
    lastBar: bars5.length ? formatIstTime(bars5[bars5.length - 1].time * 1000) : null,
    held: next.lastBlock,
  };
}

/** When the runner last checked the market and how far apart its recent checks were: times only, nothing else. */
export async function tickCadence() {
  const store = kv();
  if (!store) return null;
  const { state } = await loadState(store);
  const t = state.recentTicks;
  const gaps = t.slice(1).map((x, i) => Math.round((x - t[i]) / 60_000));
  const sorted = [...gaps].sort((a, b) => a - b);
  return {
    on: state.config?.on ?? false,
    lastTick: state.lastTick,
    minutesSinceLastTick: state.lastTick === null ? null : Math.round((Date.now() - state.lastTick) / 60_000),
    recentGapsMinutes: gaps.slice(-12),
    medianGapMinutes: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
  };
}
