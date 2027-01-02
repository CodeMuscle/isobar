/**
 * The strategy runner, run on the server on a schedule so it trades with no browser open.
 *
 * Pure: the tick takes the saved state and fresh gold bars and returns the new state, so it is tested
 * without a server. The rules are the browser runner's (lib/runner): each strategy's daily rule, schedules,
 * the risk guard's lock, pause and stop, the trade rules and sane levels, 0.50 lot a trade.
 *
 * It owns the trades it opens (ids start "srv-") and manages their stops and targets on closed 5M bars,
 * the desk plans' half-off, trailing stop and New York close exit included.
 * Browsers send it the runner's settings and a compact copy of the account, so the guard sees the same
 * balance and day as the browser, and fetch its trades, signals, log lines and alerts back.
 */
import { z } from "zod";
import {
  dayMarksFor,
  guardChecks,
  guardSchema,
  guardStateSchema,
  LOCKING,
  pnlAt,
  settingsSchema,
  summarize,
  type GuardState,
  dailyLockExpired,
  lockClears,
  scaledLots,
} from "./account";
import { deskSchema, validateLevels, type ClosedTrade, type Desk, type Position } from "./desk";
import { DRIFT_REPEAT_TRADES, driftOf, driftText } from "./drift";
import { formatNumber } from "./format";
import { summaryDue, weeklySummary } from "./weekly";
import { schedulesSchema, scheduleBlockFor, signalSchema, type SignalEvent } from "./insights";
import { instrumentMeta } from "./instruments";
import { NOTIFY_CATEGORIES, NOTIFY_SEVERITIES } from "./notify";
import { channelStop, managePlan, managedPnl } from "./plan-manage";
import { barsSchema, isPlanSetup, planGate, scaledRisk } from "./plan-runner";
import { RUNNER_ORIGIN, runnerSetups, stillValid, strategyDay } from "./runner";
import { channelLevel, DEFAULT_PLAN_RULES, mergeBars, planRulesSchema, planSetups } from "./strategies/desk-plans";
import { dailyTrend } from "./strategies/indicators";
import { PAPER_LOTS } from "./sequence";
import { levelsText, tpLevels, tpReachedText, tpsOf, tpsReached } from "./tp-levels";
import type { ReviewReport } from "./review";
import { checkTradeRules, ruleBlock } from "./trade-rules";
import { formatIstDate, istDayStart } from "./time";
import type { CalendarEvent, Candle } from "./types";

export const SRV_PREFIX = "srv-";
export const isServerTrade = (t: { id: string }) => t.id.startsWith(SRV_PREFIX);

const TF_MS: Record<string, number> = { "5m": 3e5, "15m": 9e5, "1h": 36e5, "1d": 864e5 };
/** How many bars old a setup may be and still be traded (a late tick). */
const CATCH_UP_BARS = 2;
/** The newest 5M bar must have started within this long, or the price counts as stale. */
export const FRESH_MS = 12 * 60_000;
const KEEP_CLOSED_MS = 400 * 864e5;

export const runnerConfigSchema = z.object({
  on: z.boolean(),
  tf: z.enum(["5m", "15m", "1h"]),
  off: z.array(z.string()),
  /** Setups the browser runner already dealt with, so a hand-over doesn't trade them twice. */
  seen: z.array(z.string()).max(2000).default([]),
  startDay: z.number(),
  schedules: schedulesSchema,
  settings: settingsSchema,
  guard: guardSchema,
  guardState: guardStateSchema,
  /**
   * The browser's paper account, compact: open positions, the latest closed trades, and the balance and
   * peak from everything older, so the guard's day loss, drawdown and streak match the browser's.
   */
  account: z.object({
    open: deskSchema.shape.open,
    closed: deskSchema.shape.closed,
    baseBalance: z.number(),
    peak: z.number().nullable(),
  }),
  /** The Alert center's Telegram choices, so the server sends what the browser would. */
  telegram: z
    .object({
      on: z.boolean(),
      cats: z.array(z.enum(NOTIFY_CATEGORIES)).optional(),
      min: z.enum(NOTIFY_SEVERITIES).optional(),
    })
    .optional(),
  /** The desk plans' shared rules, as set on the Strategy report. */
  plans: planRulesSchema.optional(),
  pushedAt: z.number(),
});
export type RunnerConfig = z.infer<typeof runnerConfigSchema>;

const logLine = z.object({ time: z.number(), level: z.enum(["info", "warn", "error"]), msg: z.string() });
export type ServerLog = z.infer<typeof logLine>;
const alertSchema = z.object({
  id: z.string(),
  time: z.number(),
  type: z.enum(["entry", "stop", "target", "skip", "exec", "dayloss", "manage", "tp", "drift", "summary"]),
  message: z.string(),
});
export type ServerAlert = z.infer<typeof alertSchema>;

export const serverStateSchema = z.object({
  v: z.literal(1),
  config: runnerConfigSchema.nullable(),
  /** Trades this runner opened. */
  own: deskSchema,
  seen: z.array(z.string()),
  signals: z.array(signalSchema),
  log: z.array(logLine),
  alerts: z.array(alertSchema),
  /** The guard lock this runner set, kept until a browser that has seen it resets it. */
  lock: z.object({ reason: z.string(), at: z.number(), id: z.string().optional() }).nullable(),
  lastTick: z.number().nullable(),
  /** Why entries were held back at the last tick, so a long block is logged once. */
  lastBlock: z.string().nullable(),
  ticks: z.number(),
  /**
   * The latest hand reset of the risk lock from any device, or a Start fresh. Any lock set at or before it, the
   * runner's own or one a device still carries, is a stale copy and is dropped.
   */
  lockClearedAt: z.number().default(0),
  /** The last 24 tick times, newest last, to show how regularly the scheduler calls. */
  recentTicks: z.array(z.number()).default([]),
  /** 4H bars kept between ticks: the feed serves about 180 and the trend pullback's 200 EMA needs 201. */
  h4: barsSchema.default([]),
  /** When live results were last compared with the strategy review (see driftOf). */
  driftCheckedAt: z.number().default(0),
  /** The Monday (IST) of the last week whose summary was sent. */
  summaryWeek: z.number().default(0),
});
export type ServerState = z.infer<typeof serverStateSchema>;

export const EMPTY_STATE: ServerState = {
  v: 1,
  config: null,
  own: { open: [], closed: [] },
  seen: [],
  signals: [],
  log: [],
  alerts: [],
  lock: null,
  lastTick: null,
  lastBlock: null,
  ticks: 0,
  lockClearedAt: 0,
  recentTicks: [],
  h4: [],
  driftCheckedAt: 0,
  summaryWeek: 0,
};

export interface TickInput {
  now: number;
  /** Gold 5M bars, oldest first; the last may still be forming. */
  bars5: Candle[];
  /** Gold bars at the runner's timeframe (the same array when it is 5M). */
  barsTf: Candle[];
  prevDay: { high: number; low: number } | null;
  /** Bars and the calendar for the desk plans; without them the plans wait. */
  plans?: { m15: Candle[]; h1: Candle[]; h4: Candle[]; d1: Candle[]; events: CalendarEvent[] };
  /**
   * The latest strategy review, read at most every DRIFT_EVERY_MS and for the weekly summary: live results are
   * compared with it. Left out, nothing is compared; null, there is no review.
   */
  review?: ReviewReport | null;
}

const money = (v: number) => `${v < 0 ? "−" : "+"}$${formatNumber(Math.abs(v), 2)}`;
const sideWord = (s: 1 | -1) => (s > 0 ? "BUY" : "SELL");

/** Closes an open trade on the first closed 5M bar after entry that touches its stop or target. */
export function barExit(
  p: Position,
  bars5: Candle[],
  now: number,
): { price: number; at: number; reason: "stop" | "target" } | null {
  const nowSec = now / 1000;
  for (const b of bars5) {
    // Only bars that started after the entry and have closed.
    if (b.time * 1000 < p.openedAt || b.time + 300 > nowSec) continue;
    const at = (b.time + 300) * 1000;
    const stopHit = p.stop !== null && (p.side > 0 ? b.low <= p.stop : b.high >= p.stop);
    const targetHit = p.target !== null && (p.side > 0 ? b.high >= p.target : b.low <= p.target);
    // Both inside one bar: the order inside the bar is unknown, so the stop is assumed (the cautious reading).
    if (stopHit) {
      const gapped = p.side > 0 ? b.open < p.stop! : b.open > p.stop!;
      return { price: gapped ? b.open : p.stop!, at, reason: "stop" };
    }
    if (targetHit) {
      const gapped = p.side > 0 ? b.open > p.target! : b.open < p.target!;
      return { price: gapped ? b.open : p.target!, at, reason: "target" };
    }
  }
  return null;
}

export function serverTick(prev: ServerState, input: TickInput): ServerState {
  const { now, bars5, barsTf, prevDay } = input;
  const s: ServerState = structuredClone(prev);
  const log = (level: ServerLog["level"], msg: string) => s.log.unshift({ time: now, level, msg });
  const alert = (type: ServerAlert["type"], message: string, id: string) => {
    if (!s.alerts.some((a) => a.id === id)) s.alerts.unshift({ id, time: now, type, message });
  };
  const signal = (e: SignalEvent) => {
    s.signals = [e, ...s.signals.filter((x) => x.id !== e.id)];
  };
  const cfg = s.config;
  s.lastTick = now;
  s.ticks++;
  s.recentTicks = [...(s.recentTicks ?? []), now].slice(-24);
  if (!cfg) {
    finish(s, now);
    return s;
  }

  // 1. Trades closed by hand in a browser: take the browser's close.
  const browserClosed = new Map(cfg.account.closed.filter(isServerTrade).map((c) => [c.id, c]));
  for (const p of [...s.own.open]) {
    const c = browserClosed.get(p.id);
    if (!c) continue;
    s.own.open = s.own.open.filter((x) => x.id !== p.id);
    s.own.closed.push(c);
    log(
      "info",
      `${p.strategy ?? "Runner"}: ${sideWord(p.side)} closed in the browser at ${formatNumber(c.exit, 2)}, ${money(c.pnl)}`,
    );
  }

  // Stops, targets and part closes changed by hand in a browser (on a chart or in Open positions): the newer edit wins.
  const browserOpen = new Map(cfg.account.open.filter(isServerTrade).map((p) => [p.id, p]));
  s.own.open = s.own.open.map((p) => {
    const b = browserOpen.get(p.id);
    if (!b || (b.editedAt ?? 0) <= (p.editedAt ?? 0)) return p;
    const f = (v: number | null) => (v === null ? "none" : formatNumber(v, 2));
    const what = [
      b.stop !== p.stop && `stop ${f(p.stop)} → ${f(b.stop)}`,
      b.target !== p.target && `target ${f(p.target)} → ${f(b.target)}`,
      b.lots < p.lots && `size ${p.lots.toFixed(2)} → ${b.lots.toFixed(2)} lot`,
    ].filter(Boolean);
    if (what.length) log("info", `${p.strategy ?? "Runner"}: changed in the browser, ${what.join(", ")}`);
    // A part close only ever makes the trade smaller here.
    const manage = p.manage && b.manage ? { ...p.manage, lots0: Math.min(p.manage.lots0, b.manage.lots0) } : p.manage;
    return { ...p, stop: b.stop, target: b.target, lots: Math.min(p.lots, b.lots), manage, editedAt: b.editedAt };
  });

  // A Turtle trade's stop follows its 20-day channel, day by day.
  if (input.plans)
    s.own.open = s.own.open.map((p) => {
      if (!p.manage?.channel) return p;
      const stop = channelStop(p, channelLevel(p.side, input.plans!.d1, Math.floor(now / 1000), p.manage.channel));
      if (stop === null) return p;
      log(
        "info",
        `${p.strategy}: stop moved to the ${p.manage.channel}-day ${p.side > 0 ? "low" : "high"}, ${formatNumber(stop, 2)}`,
      );
      return { ...p, stop };
    });

  // TP1, TP2 and TP3: an alert as price reaches each, on closed 5M bars since entry and the live price. The trade
  // carries on to its own exit.
  s.own.open = s.own.open.map((p) => {
    const tps = tpsOf(p);
    if (!tps) return p;
    let best = p.entry;
    for (const b of bars5) {
      if (b.time * 1000 < p.openedAt || b.time > now / 1000) continue;
      best = p.side > 0 ? Math.max(best, b.high) : Math.min(best, b.low);
    }
    const n = tpsReached(p.side, tps, best);
    const had = p.tpHit ?? 0;
    if (n <= had) return p;
    const px = bars5.length ? bars5[bars5.length - 1].close : best;
    for (let k = had + 1; k <= n; k++) {
      const text = tpReachedText(p, k, px);
      log("info", text);
      alert("tp", text, `tp${k}:${p.id}`);
    }
    return { ...p, tps, tpHit: n };
  });

  // 2. Stops and targets on closed 5M bars. A desk plan's trade steps bar by bar: half off, trail, time exit.
  for (const p0 of [...s.own.open]) {
    if (!p0.manage) continue;
    let p = p0;
    for (const b of bars5) {
      if (b.time * 1000 < p.openedAt || b.time <= p.manage!.through || b.time + 300 > now / 1000) continue;
      const step = managePlan(p, b, (b.time + 300) * 1000);
      p = { ...step.next, manage: { ...step.next.manage!, through: b.time } };
      if (step.partial) {
        const text = `${p.strategy}: half (${step.partial.lots.toFixed(2)} lot) taken at ${formatNumber(step.partial.price, 2)}, ${money(step.partial.pnl)}. Stop to entry; the rest trails.`;
        log("info", text);
        alert("manage", text, `half:${p.id}`);
      }
      if (step.exit) {
        const pnl = managedPnl(p, step.exit.price);
        const closed: ClosedTrade = {
          ...p,
          lots: p.manage!.lots0,
          exit: step.exit.price,
          pnl,
          closedAt: step.exit.at,
          reason: step.exit.reason,
        };
        s.own.open = s.own.open.filter((x) => x.id !== p.id);
        s.own.closed.push(closed);
        const what =
          step.exit.reason === "time" ? "New York close" : step.exit.reason === "stop" ? "Stop-loss" : "Take-profit";
        const text = `${what}: ${p.strategy} ${sideWord(p.side)} XAUUSD closed at ${formatNumber(step.exit.price, 2)}, ${money(pnl)}`;
        log(pnl >= 0 ? "info" : "warn", text);
        alert(step.exit.reason === "time" ? "manage" : step.exit.reason, text, `close:${p.id}`);
        break;
      }
    }
    s.own.open = s.own.open.map((x) => (x.id === p.id ? p : x));
  }
  for (const p of [...s.own.open]) {
    if (p.manage) continue;
    const hit = barExit(p, bars5, now);
    if (!hit) continue;
    const pnl = pnlAt(p, hit.price);
    const closed: ClosedTrade = { ...p, exit: hit.price, pnl, closedAt: hit.at, reason: hit.reason };
    s.own.open = s.own.open.filter((x) => x.id !== p.id);
    s.own.closed.push(closed);
    const text = `${hit.reason === "stop" ? "Stop-loss" : "Take-profit"} hit: ${p.strategy ?? "Runner"} ${sideWord(p.side)} XAUUSD ${p.lots.toFixed(2)} lot closed at ${formatNumber(hit.price, 2)}, ${money(pnl)}`;
    log(pnl >= 0 ? "info" : "warn", text);
    alert(hit.reason, text, `close:${p.id}`);
  }

  // The whole account as the guard sees it: the browser's trades plus this runner's.
  const others = (xs: Position[]) => xs.filter((x) => !isServerTrade(x));
  const ownIds = new Set([...s.own.open, ...s.own.closed].map((t) => t.id));
  const desk: Desk = {
    open: [...others(cfg.account.open), ...s.own.open],
    closed: [...cfg.account.closed.filter((c) => !isServerTrade(c) || !ownIds.has(c.id)), ...s.own.closed].sort(
      (a, b) => a.closedAt - b.closedAt,
    ),
  };

  // Live results against the backtest: a strategy clearly behind is reported, and again every 10 trades if it stays so.
  if (input.review !== undefined) {
    s.driftCheckedAt = now;
    for (const d of input.review ? driftOf(desk.closed, input.review) : []) {
      const id = `drift:${d.strategy}:${Math.floor(d.trades / DRIFT_REPEAT_TRADES)}`;
      if (!s.alerts.some((a) => a.id === id)) log("warn", driftText(d));
      alert("drift", driftText(d), id);
    }
  }

  // The weekly summary, Sunday from 6 PM IST: whether or not this runner trades, the bot's week on the account.
  const week = summaryDue(now, s.summaryWeek);
  if (week !== null) {
    s.summaryWeek = week;
    const balance = summarize(
      desk,
      { ...cfg.settings, startBalance: cfg.account.baseBalance, pnlFrom: undefined },
      {},
      now,
    ).balance;
    const fields = weeklySummary(desk.closed, balance, week, input.review);
    alert("summary", fields.map(([k, v]) => `${k}: ${v}`).join("\n"), `summary:${week}`);
    log("info", `Weekly summary ready for the week from ${formatIstDate(week)}.`);
  }

  if (!cfg.on || now < cfg.startDay) {
    finish(s, now);
    return s;
  }

  // 3. A live price: the newest 5M bar's close, if that bar ended (or is still forming) within FRESH_MS. Measured
  // from the bar's end, so a feed that publishes each bar a few minutes after it closes still counts as live.
  const last = bars5[bars5.length - 1];
  const price = last && now - (last.time * 1000 + 5 * 60_000) <= FRESH_MS ? last.close : null;

  // 4. The risk guard, as the browser runs it: a loss or drawdown limit sets the lock.
  const settings = { ...cfg.settings, startBalance: cfg.account.baseBalance, pnlFrom: undefined };
  // A daily lock from an earlier IST day has expired: clear it, so trading resumes each new day.
  if (dailyLockExpired(s.lock, now)) {
    log("info", `New IST day: the ${s.lock!.reason} lock has cleared. New entries are allowed again.`);
    alert("dayloss", `New IST day: the ${s.lock!.reason} lock cleared. Trading resumes.`, `unlock:${istDayStart(now)}`);
    s.lock = null;
    s.lockClearedAt = Math.max(s.lockClearedAt, istDayStart(now));
  }
  const fromDevice = unreset(cfg.guardState.lock, s.lockClearedAt);
  const gs: GuardState = {
    ...cfg.guardState,
    lock: unreset(s.lock, s.lockClearedAt) ?? (dailyLockExpired(fromDevice, now) ? null : fromDevice),
    peak: Math.max(cfg.account.peak ?? 0, cfg.guardState.peak ?? 0) || null,
    // The browser's marks where it has them; the 5M bars fill in the rest, so a carried-over trade counts only
    // its move since the IST day began.
    dayMarks: dayMarksFor(
      desk.open,
      istDayStart(now),
      price === null ? {} : { XAUUSD: price },
      bars5,
      cfg.guardState.dayMarks ?? null,
    ),
  };
  const sum = summarize(desk, settings, price === null ? {} : { XAUUSD: price }, now, gs);
  const fmt = (v: number) => `${v < 0 ? "−" : ""}$${formatNumber(Math.abs(v), 2)}`;
  const checks = guardChecks(sum, cfg.guard, gs, null, [], now, fmt);
  const tripped = checks.find((k) => LOCKING.has(k.id) && !k.ok);
  if (tripped && !gs.lock) {
    s.lock = { reason: `${tripped.label} (${tripped.value})`, at: now, id: tripped.id };
    gs.lock = s.lock;
    const text = `${tripped.label} reached: ${tripped.value}. ${lockClears(tripped.id)}`;
    log("warn", `Risk lock: ${text}`);
    alert("dayloss", text, `lock:${now}`);
  }

  // 5. New setups: the scanner's and playbook's at the runner's timeframe, and the desk plans' on their own.
  const rules = cfg.plans ?? DEFAULT_PLAN_RULES;
  const plans = input.plans;
  if (plans) s.h4 = mergeBars(s.h4, plans.h4);
  const found = [
    ...runnerSetups(
      barsTf,
      cfg.tf,
      { "5m": bars5 },
      prevDay,
      plans ? dailyTrend(plans.d1, Math.floor(now / 1000)) : null,
    ),
    ...(plans ? planSetups({ ...plans, h4: s.h4 }, Math.floor(now / 1000), rules).setups : []),
  ];
  const seen = new Set(s.seen);
  const fresh = found.filter(
    (x) =>
      x.status === "active" &&
      x.entry !== null &&
      x.stop !== null &&
      (x.target !== null || isPlanSetup(x)) &&
      !seen.has(x.id),
  );
  s.seen = [...fresh.map((x) => x.id), ...s.seen].slice(0, 1500);
  const sig = (x: (typeof fresh)[number], outcome: SignalEvent["outcome"], note: string, position?: string) =>
    signal({
      id: x.id,
      time: x.time * 1000,
      strategy: x.strategy,
      side: x.direction === "long" ? "buy" : "sell",
      outcome,
      note,
      position,
    });

  // On the very first tick, setups already on the chart are history, not missed trades.
  const firstTick = prev.ticks === 0;
  const live = fresh.filter((x) => now - x.time * 1000 <= (CATCH_UP_BARS + 1) * TF_MS[x.tf] && stillValid(x, price));
  if (!firstTick)
    for (const x of fresh)
      if (!live.includes(x) && x.time * 1000 >= cfg.startDay)
        sig(
          x,
          "missed",
          price === null ? "No fresh gold price at the time" : "Formed before this check, and price moved on",
        );

  const block = gs.lock
    ? `Risk guard lock: ${gs.lock.reason}`
    : gs.stopped
      ? "Automated trading is stopped on the risk guard page"
      : gs.paused
        ? "New entries are paused on the risk guard page"
        : price === null
          ? "No fresh gold price: market closed or feed down"
          : null;
  if (block !== s.lastBlock) {
    if (block) log("warn", `New entries held back. ${block}.`);
    else if (s.lastBlock) log("info", "New entries allowed again.");
    s.lastBlock = block;
  }

  const taken = new Set<string>();
  for (const x of live) {
    const side: 1 | -1 = x.direction === "long" ? 1 : -1;
    const word = sideWord(side);
    if (cfg.off.includes(x.strategy)) {
      sig(x, "skipped", "Strategy switched off on the runner");
      continue;
    }
    if (taken.has(x.strategy)) {
      sig(x, "skipped", "Another setup of this strategy was taken in the same pass");
      continue;
    }
    taken.add(x.strategy);
    const plan = isPlanSetup(x) ? x : null;
    const day = strategyDay(desk, x.strategy, now, plan ? rules.lossesPerDay : undefined);
    if (day.status !== "ready") {
      if (day.status !== "in-trade") log("info", `${x.strategy}: ${word} setup skipped. ${day.detail}.`);
      sig(x, "skipped", day.status === "in-trade" ? "Already in a trade" : day.detail);
      continue;
    }
    const sched = scheduleBlockFor(cfg.schedules, x.strategy, now);
    if (sched) {
      log("info", `${x.strategy}: ${word} setup skipped. ${sched}.`);
      sig(x, "skipped", sched);
      continue;
    }
    if (block) {
      sig(x, price === null ? "refused" : "blocked", block);
      alert(
        "skip",
        `${x.strategy}: ${word} XAUUSD skipped. ${block}.`,
        `skip:${x.strategy}:${istDayStart(now)}:${block}`,
      );
      continue;
    }
    const px = price!;
    // The owner's size factor (a restart plan's half size) scales the plans' risk and the fixed lot alike.
    const factor = cfg.settings.sizeFactor;
    const gate = plan
      ? planGate(plan, scaledRisk(rules, factor), plans?.events ?? [], now, sum.balance, px, desk.open)
      : null;
    if (gate && !gate.ok) {
      log("info", `${x.strategy}: ${word} setup skipped. ${gate.why}.`);
      sig(x, "skipped", gate.why);
      continue;
    }
    const lots = gate?.ok ? gate.lots : scaledLots(PAPER_LOTS, factor);
    const refuse =
      validateLevels(side, px, x.stop, x.target) ??
      ruleBlock(
        checkTradeRules(
          {
            side,
            price: px,
            stop: x.stop,
            target: x.target,
            lots,
            multiplier: instrumentMeta("XAUUSD").lotMultiplier,
          },
          cfg.guard.rules,
          sum.balance,
        ),
      );
    if (refuse) {
      sig(x, "refused", refuse);
      log("error", `${x.strategy}: ${word} rejected. ${refuse}`);
      alert(
        "exec",
        `${x.strategy}: ${word} XAUUSD at ${formatNumber(x.entry ?? 0, 2)} was not executed. ${refuse}`,
        `exec:${x.id}`,
      );
      continue;
    }
    const position: Position = {
      id: `${SRV_PREFIX}${x.id}`,
      symbol: "XAUUSD",
      side,
      lots,
      entry: px,
      stop: x.stop,
      target: x.target,
      openedAt: now,
      strategy: x.strategy,
      tf: x.tf,
      origin: RUNNER_ORIGIN,
      note: gate?.ok && gate.note ? `Server runner · ${gate.note}` : "Server runner",
      ...(gate?.ok ? { manage: gate.manage(px, lots) } : {}),
    };
    const tps = tpLevels(side, px, x.stop, x.target);
    if (tps) position.tps = tps;
    s.own.open.push(position);
    desk.open.push(position);
    sig(x, "opened", "Opened by the server runner", position.id);
    log(
      "info",
      `${x.strategy}: ${word} ${lots.toFixed(2)} at ${formatNumber(px, 2)} (trade ${day.taken + 1} of 3 today)${gate?.ok && gate.note ? `. ${gate.note}` : ""}`,
    );
    alert(
      "entry",
      `Entry executed: ${word} ${lots.toFixed(2)} XAUUSD at ${formatNumber(px, 2)} (${x.strategy}, server runner). ${levelsText(position)}`,
      `open:${position.id}`,
    );
  }

  finish(s, now);
  return s;
}

function finish(s: ServerState, now: number) {
  s.own.closed = s.own.closed.filter((c) => c.closedAt > now - KEEP_CLOSED_MS).slice(-3000);
  s.signals = s.signals.slice(0, 1000);
  s.log = s.log.slice(0, 300);
  s.alerts = s.alerts.slice(0, 200);
}

/** A config pushed by a browser. A lock this runner set stays until a browser that pushed after it clears it. */
/** A lock, unless a hand reset or Start fresh came after it. */
const unreset = <T extends { at: number } | null>(lock: T, clearedAt: number): T | null =>
  lock && lock.at > clearedAt ? lock : null;

export function applyConfig(prev: ServerState, cfg: RunnerConfig): ServerState {
  const known = new Set(prev.seen);
  const clearedAt = Math.max(prev.lockClearedAt, cfg.guardState.resetAt ?? 0);
  const s: ServerState = {
    ...prev,
    config: cfg,
    seen: [...cfg.seen.filter((id) => !known.has(id)), ...prev.seen].slice(0, 1500),
    lockClearedAt: clearedAt,
  };
  if (s.lock && cfg.pushedAt > s.lock.at && !cfg.guardState.lock) s.lock = null;
  s.lock = unreset(s.lock, clearedAt);
  return s;
}

/** The account copy a browser sends: open trades, recent closed ones, and the balance and peak from the rest. */
export function compactAccount(
  desk: Desk,
  startBalance: number,
  pnlFrom: number | undefined,
  now: number,
  peakFrom: { at: number } | null = null,
) {
  const counted = desk.closed
    .filter((c) => pnlFrom === undefined || now < pnlFrom || c.closedAt >= pnlFrom)
    .sort((a, b) => a.closedAt - b.closedAt);
  const cut = now - 7 * 864e5;
  const recentFrom = Math.min(
    counted.findIndex((c) => c.closedAt >= cut) === -1 ? counted.length : counted.findIndex((c) => c.closedAt >= cut),
    Math.max(0, counted.length - 50),
  );
  let base = startBalance;
  // After a fresh high the peak is what came since; the device sends that high itself with the guard state.
  let peak = peakFrom ? 0 : startBalance;
  for (const c of counted.slice(0, recentFrom)) {
    base += c.pnl;
    // A fresh high started by the owner leaves older trades out of the peak.
    if (!peakFrom || c.closedAt > peakFrom.at) peak = Math.max(peak, base);
  }
  return { open: desk.open, closed: counted.slice(recentFrom), baseBalance: base, peak };
}
