"use client";

import { tpReachedText, tpsOf, tpsReached } from "@/lib/tp-levels";
import { severityRank, type NotifyEvent } from "@/lib/notify";
import { useEffect, useRef, useState } from "react";
import {
  dayMarksFor,
  entryBlock,
  guardChecks,
  LOCKING,
  summarize,
  type Prices,
  dailyLockExpired,
  lockClears,
} from "@/lib/account";
import { effectiveState } from "@/lib/freshness";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { runStrategies } from "@/lib/strategies";
import { dailyTrend } from "@/lib/strategies/indicators";
import { formatIstTime, istDayStart } from "@/lib/time";
import { useMarketStream } from "@/hooks/market-stream";
import {
  ALERT_TYPES,
  alertsStore,
  botStore,
  guardStateStore,
  guardStore,
  logBot,
  markTelegram,
  priceAlertsStore,
  pushAlert,
  settingsStore,
  type AlertItem,
  ALERT_META,
} from "@/hooks/use-account";
import { useCalendar } from "@/hooks/use-calendar";
import { deskStore, updatePaper } from "@/hooks/use-desk";
import { useHistory } from "@/hooks/use-history";
import { usePrevDay } from "@/hooks/use-prev-day";
import { readOwnerKey } from "@/hooks/use-owner";
import { executeClose, executeOpen, managePlanTick } from "@/hooks/use-trading";
import { keep4h, runnerStore, runnerTick } from "@/hooks/use-runner";
import { isServerTrade, useServerRunnerSync } from "@/hooks/use-server-runner";
import { chartDeskTick } from "@/hooks/use-chart-desk";
import { pnlAt, riskAtEntry } from "@/lib/account";
import { GOOD_PROFIT_R, PAPER_LOTS, sequenceState } from "@/lib/sequence";
import { cn } from "@/lib/utils";

const TICK_MS = 2_000;

/**
 * Runs the paper account in the background on every page: stops and targets, the risk guard and
 * its locks, alerts, and the bot. It only ever touches this browser's paper account.
 */
/** One tab runs the engine (Web Locks), so several open tabs don't double-fire trades or alerts. */
function useLeader(): boolean {
  const [leader, setLeader] = useState(false);
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.locks) {
      const t = setTimeout(() => setLeader(true), 0);
      return () => clearTimeout(t);
    }
    const ac = new AbortController();
    let release: () => void = () => {};
    navigator.locks
      .request("isobar-engine", { signal: ac.signal }, () => {
        setLeader(true);
        return new Promise<void>((r) => (release = r));
      })
      .catch(() => {});
    return () => {
      ac.abort();
      release();
      setLeader(false);
    };
  }, []);
  return leader;
}

/** Sends one event through this app's server to Telegram, which formats, de-duplicates and retries it. */
export async function sendAlertToTelegram(
  key: string,
  event: NotifyEvent,
  test = false,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/alerts/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-isobar-passphrase": key },
      body: JSON.stringify({ event, test }),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: body?.error ?? `HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "Can't reach the app server" };
  }
}

/** Relays new alerts to Telegram through this app's server, when the user turned it on. */
async function forward(items: AlertItem[]) {
  const key = readOwnerKey();
  const s = alertsStore.get().settings;
  for (const i of items.slice(0, 5).reverse()) {
    const meta = ALERT_META[i.type];
    // The owner's choice of what goes to Telegram; the rest stays in the Alert center.
    if (s.tgCats && !s.tgCats.includes(meta.category)) continue;
    if (s.tgMin && severityRank(meta.severity) < severityRank(s.tgMin)) continue;
    if (!key) {
      markTelegram(i.id, "failed");
      continue;
    }
    const r = await sendAlertToTelegram(key, {
      category: meta.category,
      severity: meta.severity,
      title: ALERT_TYPES[i.type],
      fields: [["Event", i.message.slice(0, 300)]],
      time: i.time,
    });
    markTelegram(i.id, r.ok ? "sent" : "failed");
  }
}

export function PaperEngine() {
  const leader = useLeader();
  useServerRunnerSync(leader);
  const stream = useMarketStream();
  const cal = useCalendar();
  const [bot] = botStore.use();
  const hist = useHistory("XAUUSD", bot.tf);
  const [runner] = runnerStore.use();
  const runHist = useHistory("XAUUSD", runner.tf);
  // Liquidity Sweep + MSS and the previous-day reversal enter on 5M, whatever the runner's timeframe.
  const run5 = useHistory("XAUUSD", "5m");
  // The desk plans read 15M, 1H, 4H and daily bars, whatever the runner's timeframe.
  const p15 = useHistory("XAUUSD", "15m", false);
  const p1h = useHistory("XAUUSD", "1h", false);
  const p4h = useHistory("XAUUSD", "4h", false);
  const p1d = useHistory("XAUUSD", "1d", false);
  const prevDay = usePrevDay();
  const latest = useRef({ stream, cal, hist, runHist, run5, p15, p1h, p4h, p1d, prevDay });
  useEffect(() => {
    latest.current = { stream, cal, hist, runHist, run5, p15, p1h, p4h, p1d, prevDay };
  });

  // Stops and targets: checked on every price update.
  useEffect(() => {
    if (!leader) return;
    return stream.onUpdate((u) => {
      if (u.price === null || !(u.state === "live" || u.state === "delayed")) return;
      for (const p of deskStore.get().open) {
        if (p.symbol !== u.id) continue;
        // The always-on runner manages its own trades while it is in charge.
        if (isServerTrade(p) && runnerStore.get().where === "server") continue;
        // TP1, TP2 and TP3: one alert as the live price reaches each. The trade carries on to its own exit.
        const tps = tpsOf(p);
        if (tps) {
          const had = p.tpHit ?? 0;
          const n = Math.max(had, tpsReached(p.side, tps, u.price));
          if (n > had) {
            updatePaper(p.id, { tps, tpHit: n });
            const d = instrumentMeta(p.symbol).decimals;
            for (let k = had + 1; k <= n; k++) pushAlert("tp", tpReachedText(p, k, u.price, d), `tp${k}:${p.id}`);
          }
        }
        if (p.manage) {
          managePlanTick(p, u, u.price, Date.now());
          continue;
        }
        const hitStop = p.stop !== null && (p.side > 0 ? u.price <= p.stop : u.price >= p.stop);
        const hitTarget = p.target !== null && (p.side > 0 ? u.price >= p.target : u.price <= p.target);
        if (hitStop || hitTarget) executeClose(p, u, hitStop ? "stop" : "target");
      }
    });
  }, [leader, stream.onUpdate]); // eslint-disable-line react-hooks/exhaustive-deps

  // Price alerts: each fires once, when the live price crosses its level.
  useEffect(() => {
    if (!leader) return;
    return stream.onUpdate((u) => {
      if (u.price === null || !(u.state === "live" || u.state === "delayed")) return;
      const px = u.price;
      const due = priceAlertsStore
        .get()
        .filter((a) => !a.firedAt && a.symbol === u.id && (a.direction === "above" ? px >= a.price : px <= a.price));
      if (!due.length) return;
      const ids = new Set(due.map((a) => a.id));
      priceAlertsStore.set((list) => list.map((a) => (ids.has(a.id) ? { ...a, firedAt: Date.now() } : a)));
      const d = instrumentMeta(u.id).decimals;
      for (const a of due)
        pushAlert(
          "price",
          `${a.symbol} ${a.direction === "above" ? "rose above" : "fell below"} ${formatNumber(a.price, d)}, now ${formatNumber(px, d)}${a.note ? `: ${a.note}` : ""}`,
          `price:${a.id}`,
        );
    });
  }, [leader, stream.onUpdate]); // eslint-disable-line react-hooks/exhaustive-deps

  // Telegram relay: new alerts since this tab took the lead.
  useEffect(() => {
    if (!leader) return;
    let known = new Set(alertsStore.get().items.map((i) => i.id));
    return alertsStore.subscribe(() => {
      const a = alertsStore.get();
      const fresh = a.items.filter((i) => !known.has(i.id));
      known = new Set(a.items.map((i) => i.id));
      if (fresh.length && a.settings.telegram) void forward(fresh);
    });
  }, [leader]);

  const primed = useRef<string | null>(null);
  useEffect(() => {
    if (!leader) return;
    const t = setInterval(() => {
      const { stream: s, cal: c, hist: h } = latest.current;
      const now = Date.now();
      const prices: Prices = {};
      for (const id of ["XAUUSD", "BTCUSD", "WTOIL", "USTEC"] as const) prices[id] = s.instruments[id]?.price ?? null;
      const desk = deskStore.get();
      const settings = settingsStore.get();
      const guard = guardStore.get();
      let gs = guardStateStore.get();
      // Each carried-over trade's price at the start of the IST day, for the daily loss limit.
      const marks = dayMarksFor(desk.open, istDayStart(now), prices, latest.current.run5.candles, gs.dayMarks);
      if (JSON.stringify(marks) !== JSON.stringify(gs.dayMarks)) {
        guardStateStore.set((g) => ({ ...g, dayMarks: marks }));
        gs = guardStateStore.get();
      }
      const sum = summarize(desk, settings, prices, now, gs);

      // Track today's equity high and the all-time peak for the drawdown limits.
      const day = istDayStart(now);
      const dayHigh = gs.dayHigh?.day === day ? Math.max(gs.dayHigh.equity, sum.equity) : sum.equity;
      const peak = Math.max(gs.peak ?? sum.equity, sum.equity);
      if (
        gs.dayHigh?.day !== day ||
        Math.abs((gs.dayHigh?.equity ?? 0) - dayHigh) > 0.5 ||
        Math.abs((gs.peak ?? 0) - peak) > 0.5
      ) {
        guardStateStore.set((g) => ({ ...g, dayHigh: { day, equity: dayHigh }, peak }));
        gs = guardStateStore.get();
      }

      const xau = s.instruments.XAUUSD;
      const spread = xau?.spread ?? null;
      const events = c.data?.events ?? [];
      const fmt = (v: number) => `${v < 0 ? "−" : ""}$${formatNumber(Math.abs(v), 2)}`;
      // A daily lock from an earlier IST day has expired: clear it, so trading resumes each new day.
      if (dailyLockExpired(gs.lock, now)) {
        const was = gs.lock!.reason;
        guardStateStore.set((g) => ({ ...g, lock: null }));
        pushAlert("dayloss", `New IST day: the ${was} lock cleared. Trading resumes.`, `unlock:${day}`);
        if (botStore.get().status === "running") logBot("info", `New IST day: ${was} lock cleared.`);
        gs = guardStateStore.get();
      }
      const checks = guardChecks(sum, guard, gs, spread, events, now, fmt);
      const tripped = checks.find((k) => LOCKING.has(k.id) && !k.ok);
      if (tripped && !gs.lock) {
        guardStateStore.set((g) => ({
          ...g,
          lock: { reason: `${tripped.label} (${tripped.value})`, at: now, id: tripped.id },
        }));
        pushAlert("dayloss", `${tripped.label} reached: ${tripped.value}. ${lockClears(tripped.id)}`);
        if (botStore.get().status === "running") logBot("warn", `Risk lock: ${tripped.label}. No new entries.`);
        gs = guardStateStore.get();
      }

      // The trade sequence rule: after two wins, open trades bank a good profit; after two losses and
      // a third trade, everything still open closes.
      if (guard.sequenceRule && desk.open.length) {
        const seq = sequenceState(desk, now);
        for (const p of desk.open) {
          if (p.origin === "mt5" || p.origin === "import" || p.origin === "strategy") continue;
          const snap = s.instruments[p.symbol];
          const px = snap?.price ?? null;
          if (px === null) continue;
          const pl = pnlAt(p, px);
          const risk = riskAtEntry(p);
          const good = risk ? pl >= risk * GOOD_PROFIT_R : pl > 0;
          if (seq.closeAll || (seq.closeAtProfit && good)) {
            const done = executeClose(p, snap, "rule");
            if (done && botStore.get().status === "running")
              logBot("info", `Sequence rule closed ${p.symbol} at ${formatNumber(done.exit, 2)}: ${seq.label}`);
          }
        }
      }

      // Alerts that watch the market.
      const a = alertsStore.get().settings;
      if (spread !== null && spread > a.spreadAbove)
        pushAlert(
          "spread",
          `XAUUSD spread $${spread.toFixed(2)} is above your $${a.spreadAbove.toFixed(2)} alert`,
          `spread:${Math.floor(now / 600_000)}`,
        );
      for (const e of events) {
        if (e.impact !== "high" || e.currency !== "USD") continue;
        const lead = e.time - now;
        if (lead > 0 && lead <= a.newsMinutes * 60_000)
          pushAlert(
            "news",
            `${e.currency} ${e.title} at ${formatIstTime(e.time)} IST, in ${Math.ceil(lead / 60_000)} min`,
            `news:${e.id}`,
          );
      }

      // The strategy runner: each strategy trades gold on its own daily rule. Set to the server, the
      // server trades instead and this tab only shows what it did.
      if (runnerStore.get().where !== "server")
        runnerTick({
          candles: latest.current.runHist.candles,
          entryBars: { "5m": latest.current.run5.candles },
          prevDay: latest.current.prevDay,
          plans: {
            bars: {
              m15: latest.current.p15.candles,
              h1: latest.current.p1h.candles,
              h4: keep4h(latest.current.p4h.candles),
              d1: latest.current.p1d.candles,
            },
            events,
          },
          snap: xau,
          feed: effectiveState(xau, s.connected, now + s.clockSkewMs),
          now,
        });

      // Lines armed on the Chart desk page fire on a closed 5M bar.
      chartDeskTick(latest.current.run5.candles, xau, effectiveState(xau, s.connected, now + s.clockSkewMs), now);

      // Signals and the bot, on gold at the bot's timeframe.
      if (h.candles.length < 60) return;
      const b = botStore.get();
      const res = runStrategies({
        candles: h.candles,
        tf: b.tf,
        decimals: 2,
        prevDay: latest.current.prevDay,
        dailyTrend: dailyTrend(latest.current.p1d.candles, Math.floor(now / 1000)),
      });
      const fresh = res.setups.filter(
        (x) =>
          x.status === "active" && x.entry !== null && x.stop !== null && x.target !== null && !b.seen.includes(x.id),
      );
      if (!fresh.length) return;
      botStore.set((bb) => ({ ...bb, seen: [...fresh.map((x) => x.id), ...bb.seen].slice(0, 300) }));
      // The first pass after loading (or a timeframe change) only learns what is already on the chart:
      // alerts and entries are for setups that appear while you watch.
      if (primed.current !== b.tf) {
        primed.current = b.tf;
        return;
      }
      const feed = effectiveState(xau, s.connected, now + s.clockSkewMs);
      for (const x of fresh) {
        const side = x.direction === "long" ? "BUY" : "SELL";
        if (x.confirmations.length >= a.minConfirm)
          pushAlert(
            x.direction === "long" ? "buy" : "sell",
            `${side} signal: ${x.strategy} ${b.tf} at ${formatNumber(x.entry!, 2)}, ${x.confirmations.length} confirmation${x.confirmations.length === 1 ? "" : "s"}`,
          );
        if (b.status !== "running") continue;
        if (b.strategies.length && !b.strategies.includes(x.strategy)) continue;
        logBot("info", `${side} signal, ${x.strategy} ${b.tf} at ${formatNumber(x.entry!, 2)}`);
        if (!b.autoTrade) continue;
        if (x.confirmations.length < b.minConfirm) {
          logBot("info", `Skipped: ${x.confirmations.length} confirmations, below your ${b.minConfirm}`);
          continue;
        }
        const now2 = summarize(deskStore.get(), settings, prices, Date.now(), gs);
        const block = gs.stopped
          ? "Automated trading is stopped"
          : entryBlock(guardChecks(now2, guard, gs, spread, events, Date.now(), fmt), gs);
        if (block) {
          logBot("warn", `Entry skipped: ${block}`);
          continue;
        }
        if (now2.tradesToday >= settings.maxTrades) {
          logBot("warn", `Entry skipped: ${now2.tradesToday} of ${settings.maxTrades} trades used today`);
          continue;
        }
        const lots = PAPER_LOTS;
        const r = executeOpen(
          {
            symbol: "XAUUSD",
            side: x.direction === "long" ? 1 : -1,
            stop: x.stop,
            target: x.target,
            strategy: x.strategy,
            tf: b.tf,
            origin: "bot",
            requested: x.entry,
          },
          xau,
          feed,
        );
        logBot(
          r.ok ? "info" : "error",
          r.ok
            ? `Order filled: ${side} ${lots.toFixed(2)} XAUUSD at ${formatNumber(r.position.entry, 2)}`
            : `Order rejected: ${r.error}`,
        );
      }
    }, TICK_MS);
    return () => clearInterval(t);
  }, [leader]);

  return <Toasts />;
}

/** On-page pop-ups for new alerts (only this browser sees them). */
function Toasts() {
  const [alerts] = alertsStore.use();
  const [shown, setShown] = useState<AlertItem[]>([]);
  const seenRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (seenRef.current === null) {
      seenRef.current = new Set(alerts.items.map((i) => i.id));
      return;
    }
    const fresh = alerts.items.filter((i) => !seenRef.current!.has(i.id));
    fresh.forEach((i) => seenRef.current!.add(i.id));
    if (!fresh.length || !alerts.settings.popups) return;
    setShown((s) => [...fresh, ...s].slice(0, window.innerWidth < 640 ? 1 : 3));
    const ids = fresh.map((f) => f.id);
    const t = setTimeout(() => setShown((s) => s.filter((x) => !ids.includes(x.id))), 6_000);
    return () => clearTimeout(t);
  }, [alerts]);
  return (
    <div
      // Phones: along the bottom edge, level with the chat button and clear of it. Wider screens: above it.
      className="pointer-events-none fixed right-3 bottom-[max(5rem,calc(env(safe-area-inset-bottom)+4.5rem))] z-50 grid w-[min(380px,calc(100vw-24px))] gap-2 max-sm:right-[4.5rem] max-sm:bottom-[max(1rem,env(safe-area-inset-bottom))] max-sm:left-3 max-sm:w-auto"
      role="status"
      aria-live="polite"
      data-testid="toasts"
    >
      {shown.map((t) => (
        <button
          type="button"
          key={t.id}
          onClick={() => setShown((s) => s.filter((x) => x.id !== t.id))}
          className={cn(
            "bg-card pointer-events-auto rounded-lg border border-l-[3px] px-3.5 py-2.5 text-left text-[13px] shadow-lg",
            t.type === "stop" || t.type === "dayloss"
              ? "border-l-down"
              : t.type === "target" || t.type === "buy"
                ? "border-l-up"
                : "border-l-primary",
          )}
        >
          <b className="text-muted-foreground block text-xs font-medium">{ALERT_TYPES[t.type]}</b>
          <span className="whitespace-pre-line">{t.message}</span>
          <span className="sr-only"> (tap to dismiss)</span>
        </button>
      ))}
    </div>
  );
}
