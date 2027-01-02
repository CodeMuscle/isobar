"use client";

import { z } from "zod";
import { scaledLots, summarize } from "@/lib/account";
import { PAPER_LOTS } from "@/lib/sequence";
import { formatNumber } from "@/lib/format";
import { barsSchema, isPlanSetup, planGate, scaledRisk } from "@/lib/plan-runner";
import { firstStartDay, RUNNER_LAUNCH, RUNNER_ORIGIN, runnerSetups, stillValid, strategyDay } from "@/lib/runner";
import {
  channelLevel,
  DEFAULT_PLAN_RULES,
  planRulesSchema,
  mergeBars,
  planSetups,
  type PlanBars,
  type PlanRules,
} from "@/lib/strategies/desk-plans";
import { dailyTrend } from "@/lib/strategies/indicators";
import { istDayStart } from "@/lib/time";
import type { CalendarEvent, Candle, FeedState, InstrumentSnapshot } from "@/lib/types";
import { botStore, guardStateStore, logBot, pushAlert, settingsStore } from "./use-account";
import { channelStop } from "@/lib/plan-manage";
import { deskStore, updatePaper } from "./use-desk";
import { recordSignal, scheduleBlock } from "./use-insights";
import { localStore } from "./use-local";
import { executeOpen } from "./use-trading";

export const RUNNER_TFS = ["5m", "15m", "1h"] as const;
const runnerLog = z.object({ time: z.number(), level: z.enum(["info", "warn", "error"]), msg: z.string() });
export type RunnerLog = z.infer<typeof runnerLog>;

export const runnerSchema = z.object({
  /** Trades on this device only; turn it off on other devices that sync the same account. */
  on: z.boolean(),
  /** IST midnight the runner (and the account's P&L) starts from; 0 until first set. */
  startDay: z.number(),
  tf: z.enum(RUNNER_TFS),
  /** Strategies left out. Anything not listed trades, so new strategies join by themselves. */
  off: z.array(z.string()),
  /** Setup ids already handled, so each is traded once. */
  seen: z.array(z.string()),
  log: z.array(runnerLog),
  /** The start day whose fresh-start reset has been applied. */
  resetFor: z.number(),
  /** Set once the start day has been checked against the launch day. */
  launchFixed: z.boolean().optional(),
  /** Where the runner trades: this browser (while a tab is open) or the server (always on). */
  where: z.enum(["browser", "server"]).optional(),
  /** The desk plans' shared rules: risk, losses per day, news window, London target and range limit. */
  plans: planRulesSchema.optional(),
});
export type Runner = z.infer<typeof runnerSchema>;
export const runnerStore = localStore("isobar.runner.v1", runnerSchema, {
  on: true,
  startDay: 0,
  tf: "15m",
  off: [],
  seen: [],
  log: [],
  resetFor: 0,
});

/**
 * 4H bars kept between visits. The feed serves about 180, and the trend pullback's 200 EMA needs 201 closed
 * ones, so the runner keeps every 4H bar it sees until the history is long enough.
 */
export const bars4hStore = localStore("isobar.bars-4h.v1", barsSchema, []);

/** Saves fresh 4H bars with the kept ones and returns the whole history. */
export function keep4h(fresh: Candle[]): Candle[] {
  const saved = bars4hStore.get();
  if (!fresh.length) return saved;
  const merged = mergeBars(saved, fresh);
  const last = merged[merged.length - 1];
  const prev = saved[saved.length - 1];
  if (merged.length !== saved.length || last?.time !== prev?.time || last?.close !== prev?.close)
    bars4hStore.set(merged);
  return merged;
}

export const planRulesOf = (r: Pick<Runner, "plans">): PlanRules => r.plans ?? DEFAULT_PLAN_RULES;

export function logRunner(level: RunnerLog["level"], msg: string) {
  runnerStore.set((r) => ({ ...r, log: [{ time: Date.now(), level, msg }, ...r.log].slice(0, 300) }));
}

const DAY = 864e5;
/** How many bars old a setup may be when a tab opens and still be traded. */
const CATCH_UP_BARS = 2;
const TF_MS: Record<string, number> = { "5m": 3e5, "15m": 9e5, "1h": 36e5, "1d": 864e5 };

/** Sets the runner's first start on a new device, without stopping today's trading. */
function firstStart(now: number) {
  const startDay = firstStartDay(now);
  runnerStore.set((r) => ({ ...r, startDay, seen: [], resetFor: 0, launchFixed: true }));
  settingsStore.set((s) => ({ ...s, pnlFrom: startDay }));
  if (botStore.get().status !== "stopped") {
    botStore.set((b) => ({ ...b, status: "stopped", since: now }));
    logBot("info", "Stopped: the strategy runner trades each strategy on its own now");
  }
  logRunner("info", `Runner on. It trades every day from ${now < startDay ? "the start day" : "today"}, 00:00 IST.`);
}

/**
 * The first version set the start to the midnight after the first visit, so a device first opened on the
 * launch day waited a day. Moves such a start back to the launch day, once.
 */
function fixLaunchStart(r: Runner, now: number) {
  if (r.launchFixed) return r;
  const late = r.startDay === RUNNER_LAUNCH + DAY && now < r.startDay;
  runnerStore.set((x) => ({ ...x, launchFixed: true, ...(late ? { startDay: RUNNER_LAUNCH, resetFor: 0 } : {}) }));
  if (late) {
    settingsStore.set((s) => ({ ...s, pnlFrom: RUNNER_LAUNCH }));
    logRunner("info", "Start moved to today: the runner trades from now on, every day.");
  }
  return runnerStore.get();
}

/**
 * Starts the runner afresh: the old bot stops, and from the next IST midnight the account's P&L and the
 * strategy report count from zero. Earlier trades stay in the journal.
 */
export function startFresh(now = Date.now()) {
  const startDay = istDayStart(now) + DAY;
  runnerStore.set((r) => ({ ...r, startDay, seen: [], resetFor: 0 }));
  settingsStore.set((s) => ({ ...s, pnlFrom: startDay }));
  if (botStore.get().status !== "stopped") {
    botStore.set((b) => ({ ...b, status: "stopped", since: now }));
    logBot("info", "Stopped: the strategy runner trades each strategy on its own now");
  }
  logRunner("info", "Paper trading stopped. The runner and a zero P&L start at the next IST midnight.");
}

/** On the start day, clears the account's old equity high and any risk lock, once. */
function applyFreshStart(r: Runner, now: number) {
  if (!r.startDay || now < r.startDay || r.resetFor === r.startDay) return;
  guardStateStore.set((g) => ({ ...g, peak: null, dayHigh: null, lock: null }));
  runnerStore.set((x) => ({ ...x, resetFor: r.startDay }));
  logRunner("info", "New start: P&L counts from zero today");
}

let primed: string | null = null;

/** One pass of the runner, called by the background engine every couple of seconds. */
export function runnerTick(input: {
  candles: Candle[];
  /** Finer bars for setups that enter on a lower timeframe than the runner's (see runnerSetups). */
  entryBars?: Partial<Record<Runner["tf"], Candle[]>>;
  prevDay: { high: number; low: number } | null;
  /** Bars and the calendar for the desk plans; without them the plans wait. */
  plans?: { bars: PlanBars; events: CalendarEvent[] };
  snap: InstrumentSnapshot | undefined;
  feed: FeedState;
  now: number;
}) {
  const { candles, prevDay, snap, feed, now } = input;
  let r = runnerStore.get();
  if (!r.startDay) firstStart(now);
  r = fixLaunchStart(runnerStore.get(), now);
  applyFreshStart(r, now);
  // A Turtle trade's stop follows its 20-day channel, day by day.
  if (input.plans)
    for (const p of deskStore.get().open) {
      if (!p.manage?.channel || p.symbol !== "XAUUSD") continue;
      const level = channelLevel(p.side, input.plans.bars.d1, Math.floor(now / 1000), p.manage.channel);
      const stop = channelStop(p, level);
      if (stop !== null) {
        updatePaper(p.id, { stop });
        logRunner(
          "info",
          `${p.strategy}: stop moved to the ${p.manage.channel}-day ${p.side > 0 ? "low" : "high"}, ${formatNumber(stop, 2)}`,
        );
      }
    }
  if (!r.on || now < r.startDay || candles.length < 60) return;

  const rules = planRulesOf(r);
  const found = [
    ...runnerSetups(
      candles,
      r.tf,
      input.entryBars ?? {},
      prevDay,
      input.plans ? dailyTrend(input.plans.bars.d1, Math.floor(now / 1000)) : null,
    ),
    ...(input.plans ? planSetups(input.plans.bars, Math.floor(now / 1000), rules).setups : []),
  ];
  const fresh = found.filter(
    (x) =>
      x.status === "active" &&
      x.entry !== null &&
      x.stop !== null &&
      (x.target !== null || isPlanSetup(x)) &&
      !r.seen.includes(x.id),
  );
  if (!fresh.length) return;
  runnerStore.set((x) => ({ ...x, seen: [...fresh.map((s) => s.id), ...x.seen].slice(0, 600) }));
  // The first pass after loading (or a timeframe change) trades only setups from the last couple of bars
  // that the price has not yet run through; older ones were missed while no tab was open.
  const catchUp = primed !== r.tf;
  primed = r.tf;
  const price = snap?.price ?? null;
  const live = catchUp
    ? fresh.filter((x) => now - x.time * 1000 <= (CATCH_UP_BARS + 1) * TF_MS[x.tf] && stillValid(x, price))
    : fresh;
  const sig = (
    x: (typeof fresh)[number],
    outcome: Parameters<typeof recordSignal>[0]["outcome"],
    note: string,
    position?: string,
  ) =>
    recordSignal({
      id: x.id,
      time: x.time * 1000,
      strategy: x.strategy,
      side: x.direction === "long" ? "buy" : "sell",
      outcome,
      note,
      position,
    });
  for (const x of fresh)
    if (!live.includes(x) && x.time * 1000 >= r.startDay) sig(x, "missed", "Formed while no tab was open");
  const taken = new Set<string>();
  for (const x of live) {
    if (r.off.includes(x.strategy)) {
      sig(x, "skipped", "Strategy switched off on the runner");
      continue;
    }
    if (taken.has(x.strategy)) {
      sig(x, "skipped", "Another setup of this strategy was taken in the same pass");
      continue;
    }
    taken.add(x.strategy);
    const side = x.direction === "long" ? "BUY" : "SELL";
    const plan = isPlanSetup(x) ? x : null;
    const day = strategyDay(deskStore.get(), x.strategy, now, plan ? rules.lossesPerDay : undefined);
    if (day.status !== "ready") {
      if (day.status !== "in-trade") logRunner("info", `${x.strategy}: ${side} setup skipped. ${day.detail}.`);
      sig(x, "skipped", day.status === "in-trade" ? "Already in a trade" : day.detail);
      continue;
    }
    const sched = scheduleBlock(x.strategy, now);
    if (sched) {
      logRunner("info", `${x.strategy}: ${side} setup skipped. ${sched}.`);
      sig(x, "skipped", sched);
      continue;
    }
    const gs = guardStateStore.get();
    const block = gs.lock
      ? `Risk guard lock: ${gs.lock.reason}`
      : gs.stopped
        ? "Automated trading is stopped on the risk guard page"
        : gs.paused
          ? "New entries are paused on the risk guard page"
          : null;
    if (block) {
      logRunner("warn", `${x.strategy}: ${side} skipped. ${block}`);
      sig(x, "blocked", block);
      // Once per strategy, reason and day, so a long lock doesn't flood the Alert center.
      pushAlert(
        "skip",
        `${x.strategy}: ${side} XAUUSD skipped. ${block}.`,
        `skip:${x.strategy}:${istDayStart(now)}:${block}`,
      );
      continue;
    }
    // A desk plan stays out around the big US releases and sizes the trade by risk. The owner's size factor (a
    // restart plan's half size) scales the plans' risk and the fixed lot alike.
    const factor = settingsStore.get().sizeFactor;
    const gate = plan
      ? planGate(
          plan,
          scaledRisk(rules, factor),
          input.plans?.events ?? [],
          now,
          summarize(deskStore.get(), settingsStore.get(), {}, now).balance,
          snap?.price ?? null,
          deskStore.get().open,
        )
      : null;
    if (gate && !gate.ok) {
      logRunner("info", `${x.strategy}: ${side} setup skipped. ${gate.why}.`);
      sig(x, "skipped", gate.why);
      continue;
    }
    const out = executeOpen(
      {
        symbol: "XAUUSD",
        side: x.direction === "long" ? 1 : -1,
        stop: x.stop,
        target: x.target,
        strategy: x.strategy,
        tf: x.tf,
        origin: RUNNER_ORIGIN,
        requested: x.entry,
        ...(gate?.ok && gate.note ? { note: gate.note } : {}),
      },
      snap,
      feed,
      {
        ignoreSequence: true,
        ...(gate?.ok ? { lots: gate.lots, manage: gate.manage } : { lots: scaledLots(PAPER_LOTS, factor) }),
      },
    );
    sig(x, out.ok ? "opened" : "refused", out.ok ? "Opened" : out.error, out.ok ? out.position.id : undefined);
    if (!out.ok)
      pushAlert(
        "exec",
        `${x.strategy}: ${side} XAUUSD at ${formatNumber(x.entry ?? 0, 2)} was not executed. ${out.error}`,
        `exec:${x.id}`,
      );
    logRunner(
      out.ok ? "info" : "error",
      out.ok
        ? `${x.strategy}: ${side} ${out.position.lots.toFixed(2)} at ${formatNumber(out.position.entry, 2)} (trade ${day.taken + 1} of 3 today)${gate?.ok && gate.note ? `. ${gate.note}` : ""}`
        : `${x.strategy}: ${side} rejected. ${out.error}`,
    );
  }
}
