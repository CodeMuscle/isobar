"use client";

import { useEffect } from "react";
import { z } from "zod";
import { DEFAULT_GUARD_STATE } from "@/lib/account";
import type { Desk } from "@/lib/desk";
import { compactAccount, isServerTrade, type RunnerConfig, type ServerAlert } from "@/lib/server-runner";
import type { SignalEvent } from "@/lib/insights";
import { mergeDesk } from "@/lib/sync";
import { alertsStore, guardStateStore, guardStore, settingsStore } from "./use-account";
import { deskStore } from "./use-desk";
import { scheduleStore, signalStore } from "./use-insights";
import { localStore } from "./use-local";
import { errorOf, ownerFetch, readOwnerKey } from "./use-owner";
import { runnerStore } from "./use-runner";

/** What the browser last heard from the always-on runner. Not synced: each device asks for itself. */
export const serverRunnerStore = localStore(
  "isobar.server-runner.v1",
  z.object({
    lastFetch: z.number().nullable(),
    lastPush: z.number().nullable(),
    /** The last push that carried no risk lock; a server lock older than this was already reset here. */
    clearedAt: z.number(),
    error: z.string().nullable(),
    tickSecretSet: z.boolean().nullable(),
    lastTick: z.number().nullable(),
    ticks: z.number(),
    held: z.string().nullable(),
  }),
  {
    lastFetch: null,
    lastPush: null,
    clearedAt: 0,
    error: null,
    tickSecretSet: null,
    lastTick: null,
    ticks: 0,
    held: null,
  },
);

const wallClock = () => Date.now();
export const serverMode = () => runnerStore.get().where === "server";

/** The settings and account copy the server runner works from. */
export function buildConfig(now: number, on = runnerStore.get().on): RunnerConfig {
  const r = runnerStore.get();
  const settings = settingsStore.get();
  const gs = guardStateStore.get();
  const a = alertsStore.get().settings;
  return {
    on: on && r.where === "server",
    tf: r.tf,
    off: r.off,
    seen: r.seen.slice(0, 500),
    startDay: r.startDay,
    schedules: scheduleStore.get(),
    settings,
    guard: guardStore.get(),
    guardState: { ...DEFAULT_GUARD_STATE, ...gs },
    account: compactAccount(
      deskStore.get(),
      settings.startBalance,
      settings.pnlFrom,
      now,
      guardStateStore.get().peakFrom ?? null,
    ),
    telegram: { on: a.enabled && a.telegram, cats: a.tgCats, min: a.tgMin },
    ...(r.plans ? { plans: r.plans } : {}),
    pushedAt: now,
  };
}

export async function pushConfig(now = wallClock(), on?: boolean) {
  if (!readOwnerKey()) return { ok: false as const, error: "Enter the owner passphrase on Sync & connections first" };
  const cfg = buildConfig(now, on);
  const res = await ownerFetch("/api/runner", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cfg),
  }).catch(() => null);
  if (!res) return fail("Can't reach the app server");
  if (!res.ok) return fail(await errorOf(res));
  serverRunnerStore.set((s) => ({
    ...s,
    lastPush: now,
    error: null,
    clearedAt: cfg.guardState.lock ? s.clearedAt : now,
  }));
  return { ok: true as const };
}

const fail = (error: string) => {
  serverRunnerStore.set((s) => ({ ...s, error }));
  return { ok: false as const, error };
};

interface ServerView {
  tickSecretSet: boolean;
  lastTick: number | null;
  ticks: number;
  held: string | null;
  lock: { reason: string; at: number } | null;
  lockClearedAt?: number;
  own: Desk;
  signals: SignalEvent[];
  log: { time: number; level: "info" | "warn" | "error"; msg: string }[];
  alerts: ServerAlert[];
}

/** Brings the server runner's trades, signals, log and alerts into this browser. */
export async function pullServer(now = wallClock()) {
  if (!readOwnerKey()) return fail("Enter the owner passphrase on Sync & connections first");
  const res = await ownerFetch("/api/runner").catch(() => null);
  if (!res) return fail("Can't reach the app server");
  if (!res.ok) return fail(await errorOf(res));
  const v = (await res.json()) as ServerView;
  applyServerView(v, now);
  return { ok: true as const };
}

export function applyServerView(v: ServerView, now: number) {
  // Trades: union by id, closed beats open, so a trade closed here or there stays closed.
  deskStore.set((d) => mergeDesk(d, v.own, new Set(), true, now));
  // Signals: the server's word for its own setups.
  const ids = new Set(v.signals.map((x) => x.id));
  signalStore.set((s) => ({
    items: [...v.signals, ...s.items.filter((x) => !ids.has(x.id))].sort((a, b) => b.time - a.time).slice(0, 2000),
  }));
  // Log lines, marked as the server's.
  runnerStore.set((r) => {
    const have = new Set(r.log.map((l) => `${l.time}|${l.msg}`));
    const add = v.log.map((l) => ({ ...l, msg: `Server: ${l.msg}` })).filter((l) => !have.has(`${l.time}|${l.msg}`));
    return add.length ? { ...r, log: [...add, ...r.log].sort((a, b) => b.time - a.time).slice(0, 300) } : r;
  });
  // Alerts: added once each; the server already sent any Telegram message.
  alertsStore.set((a) => {
    const have = new Set(a.items.map((i) => i.id));
    const add = v.alerts
      .filter((x) => !have.has(`srv:${x.id}`) && !a.sent.includes(`srv:${x.id}`))
      .map((x) => ({ id: `srv:${x.id}`, time: x.time, type: x.type, message: x.message, read: false }));
    if (!add.length) return a;
    return {
      ...a,
      items: [...add, ...a.items].sort((p, q) => q.time - p.time).slice(0, 300),
      sent: [...add.map((x) => x.id), ...a.sent].slice(0, 400),
    };
  });
  // A reset made on another device (or a Start fresh) clears this device's copy of an older lock.
  const cleared = v.lockClearedAt ?? 0;
  const mine = guardStateStore.get();
  if (mine.lock && mine.lock.at <= cleared)
    guardStateStore.set((g) => ({ ...g, lock: null, resetAt: Math.max(g.resetAt, cleared) }));
  // A risk lock the server set, unless this browser has reset it since.
  const st = serverRunnerStore.get();
  if (v.lock && v.lock.at > st.clearedAt && !guardStateStore.get().lock)
    guardStateStore.set((g) => ({ ...g, lock: v.lock }));
  serverRunnerStore.set((s) => ({
    ...s,
    lastFetch: now,
    error: null,
    tickSecretSet: v.tickSecretSet,
    lastTick: v.lastTick,
    ticks: v.ticks,
    held: v.held,
  }));
}

const PULL_MS = 30_000;
const PUSH_DEBOUNCE_MS = 4_000;

/**
 * Clears the risk lock here and, when the server runs the strategies, on the server at once. Without this, a
 * fetch from the server in the seconds before the debounced push could copy the server's older lock back in,
 * and the next push would send it straight back.
 */
export async function resetRiskLock(now = wallClock()): Promise<{ ok: boolean; error?: string }> {
  serverRunnerStore.set((s) => ({ ...s, clearedAt: now }));
  // resetAt travels with the settings, so the server drops this lock however many devices still carry a copy.
  guardStateStore.set((g) => ({ ...g, lock: null, resetAt: now }));
  if (!serverMode()) return { ok: true };
  const res = await pushConfig(now);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/** Mounted once in the shell: while the runner is set to the server, keeps the two in step. */
export function useServerRunnerSync(leader: boolean) {
  const [runner] = runnerStore.use();
  const on = runner.where === "server";
  useEffect(() => {
    if (!on || !leader) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void pushConfig(), PUSH_DEBOUNCE_MS);
    };
    const stores = [runnerStore, scheduleStore, settingsStore, guardStore, guardStateStore, deskStore, alertsStore];
    const offs = stores.map((s) => s.subscribe(schedule));
    void pushConfig().then(() => pullServer());
    const poll = setInterval(() => void pullServer(), PULL_MS);
    const onVis = () => document.visibilityState === "visible" && void pullServer();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      offs.forEach((o) => o());
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [on, leader]);
}

export { isServerTrade };
