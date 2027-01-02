"use client";

import { useMemo } from "react";
import { z } from "zod";
import { NOTIFY_CATEGORIES, NOTIFY_SEVERITIES, type NotifyCategory, type NotifySeverity } from "@/lib/notify";
import {
  DEFAULT_GUARD,
  DEFAULT_GUARD_STATE,
  DEFAULT_SETTINGS,
  guardSchema,
  guardStateSchema,
  settingsSchema,
  summarize,
  type Prices,
} from "@/lib/account";
import { useMarketStream } from "./market-stream";
import { useNow } from "./use-now";
import { deskStore } from "./use-desk";
import { localStore } from "./use-local";

export const settingsStore = localStore("isobar.settings.v1", settingsSchema, DEFAULT_SETTINGS);
export const guardStore = localStore("isobar.guard.v1", guardSchema, DEFAULT_GUARD);
export const guardStateStore = localStore("isobar.guard-state.v1", guardStateSchema, DEFAULT_GUARD_STATE);

// ---------- bot ----------

export const BOT_TFS = ["5m", "15m", "1h"] as const;
const botLog = z.object({ time: z.number(), level: z.enum(["info", "warn", "error"]), msg: z.string() });
export const botSchema = z.object({
  status: z.enum(["running", "paused", "stopped"]),
  since: z.number(),
  /** Scanner strategies the bot may trade; empty means all of them. */
  strategies: z.array(z.string()),
  tf: z.enum(BOT_TFS),
  autoTrade: z.boolean(),
  minConfirm: z.number().int().min(0).max(6),
  /** Setup ids already alerted or traded, so each fires once. */
  seen: z.array(z.string()),
  log: z.array(botLog),
});
export type Bot = z.infer<typeof botSchema>;
export type BotLog = z.infer<typeof botLog>;
export const botStore = localStore("isobar.bot.v1", botSchema, {
  status: "stopped",
  since: 0,
  strategies: [],
  tf: "15m",
  autoTrade: false,
  minConfirm: 2,
  seen: [],
  log: [],
});
export function logBot(level: BotLog["level"], msg: string) {
  botStore.set((b) => ({ ...b, log: [{ time: Date.now(), level, msg }, ...b.log].slice(0, 200) }));
}

// ---------- alerts ----------

export const ALERT_TYPES = {
  buy: "New BUY signal",
  sell: "New SELL signal",
  entry: "Entry executed",
  stop: "Stop-loss hit",
  target: "Take-profit hit",
  manage: "Plan trade managed",
  tp: "TP level reached",
  dayloss: "Risk limit reached",
  rule: "Sequence rule",
  spread: "Spread too high",
  news: "Economic news alert",
  feed: "Price feed down",
  bot: "Bot stopped",
  price: "Price alert",
  exec: "Trade not executed",
  skip: "Trade skipped by risk checks",
  drift: "Strategy behind its backtest",
  summary: "Weekly summary",
} as const;
export type AlertType = keyof typeof ALERT_TYPES;
export const ALERT_GROUP: Record<AlertType, "signals" | "trades" | "risk" | "system"> = {
  buy: "signals",
  sell: "signals",
  entry: "trades",
  stop: "trades",
  target: "trades",
  manage: "trades",
  tp: "trades",
  dayloss: "risk",
  rule: "risk",
  spread: "risk",
  news: "system",
  feed: "system",
  bot: "system",
  price: "signals",
  exec: "trades",
  skip: "risk",
  drift: "risk",
  summary: "trades",
};

/** How each alert is filed and how urgent it is, for Telegram. */
export const ALERT_META: Record<AlertType, { category: NotifyCategory; severity: NotifySeverity }> = {
  buy: { category: "lifecycle", severity: "info" },
  sell: { category: "lifecycle", severity: "info" },
  price: { category: "lifecycle", severity: "info" },
  entry: { category: "lifecycle", severity: "info" },
  stop: { category: "lifecycle", severity: "info" },
  target: { category: "lifecycle", severity: "info" },
  manage: { category: "lifecycle", severity: "info" },
  tp: { category: "lifecycle", severity: "info" },
  skip: { category: "lifecycle", severity: "warning" },
  dayloss: { category: "lifecycle", severity: "warning" },
  rule: { category: "lifecycle", severity: "warning" },
  exec: { category: "execution", severity: "critical" },
  spread: { category: "data", severity: "warning" },
  feed: { category: "data", severity: "warning" },
  news: { category: "platform", severity: "info" },
  bot: { category: "agent", severity: "warning" },
  drift: { category: "execution", severity: "warning" },
  summary: { category: "lifecycle", severity: "info" },
};
const alertItem = z.object({
  id: z.string(),
  time: z.number(),
  type: z.enum(Object.keys(ALERT_TYPES) as [AlertType, ...AlertType[]]),
  message: z.string(),
  read: z.boolean(),
  /** Telegram delivery, when the relay was on. */
  tg: z.enum(["sent", "failed"]).optional(),
});
export type AlertItem = z.infer<typeof alertItem>;
export const alertsSchema = z.object({
  settings: z.object({
    enabled: z.boolean(),
    popups: z.boolean(),
    minConfirm: z.number().int().min(0).max(6),
    spreadAbove: z.number().nonnegative(),
    newsMinutes: z.number().int().nonnegative(),
    telegram: z.boolean(),
    /** Lowest severity sent to Telegram; unset sends everything. */
    tgMin: z.enum(NOTIFY_SEVERITIES).optional(),
    /** Categories sent to Telegram; unset sends all. */
    tgCats: z.array(z.enum(NOTIFY_CATEGORIES)).optional(),
  }),
  items: z.array(alertItem),
  /** Keys of one-off alerts already sent (news events, spread episodes). */
  sent: z.array(z.string()),
});
export const alertsStore = localStore("isobar.alerts.v1", alertsSchema, {
  settings: { enabled: true, popups: true, minConfirm: 2, spreadAbove: 0.35, newsMinutes: 15, telegram: false },
  items: [],
  sent: [],
});

/** Fires an alert once per key. Returns whether it was recorded. */
export function pushAlert(type: AlertType, message: string, onceKey?: string): boolean {
  let added = false;
  alertsStore.set((a) => {
    if (!a.settings.enabled) return a;
    if (onceKey && a.sent.includes(onceKey)) return a;
    added = true;
    return {
      ...a,
      items: [{ id: crypto.randomUUID(), time: Date.now(), type, message, read: false }, ...a.items].slice(0, 300),
      sent: onceKey ? [onceKey, ...a.sent].slice(0, 400) : a.sent,
    };
  });
  return added;
}

export function markTelegram(id: string, tg: "sent" | "failed") {
  alertsStore.set((a) => ({ ...a, items: a.items.map((i) => (i.id === id ? { ...i, tg } : i)) }));
}

// ---------- price alerts ----------

/** An alert set above the price fires when it rises to it; one below, when it falls to it. */
export const alertDirection = (level: number, now: number): "above" | "below" => (level >= now ? "above" : "below");

const priceAlert = z.object({
  id: z.string(),
  symbol: z.enum(["XAUUSD", "BTCUSD", "WTOIL", "USTEC"]),
  direction: z.enum(["above", "below"]),
  price: z.number().positive(),
  note: z.string().optional(),
  createdAt: z.number(),
  /** Set once it has fired; fired alerts stay listed until removed. */
  firedAt: z.number().optional(),
  origin: z.enum(["agent", "manual"]).optional(),
});
export type PriceAlert = z.infer<typeof priceAlert>;
export const priceAlertsStore = localStore("isobar.price-alerts.v1", z.array(priceAlert), []);

export function addPriceAlert(a: Omit<PriceAlert, "id" | "createdAt">): PriceAlert {
  const item = { ...a, id: crypto.randomUUID(), createdAt: Date.now() };
  priceAlertsStore.set((list) => [item, ...list].slice(0, 50));
  return item;
}
export const removePriceAlert = (id: string) => priceAlertsStore.set((list) => list.filter((a) => a.id !== id));
/** Moves a waiting alert to a new level; which way it fires follows from where the price is now. */
export function movePriceAlert(id: string, price: number, now: number | null) {
  priceAlertsStore.set((list) =>
    list.map((a) =>
      a.id === id && !a.firedAt
        ? { ...a, price, direction: now === null ? a.direction : alertDirection(price, now) }
        : a,
    ),
  );
}

// ---------- execution log ----------

const order = z.object({
  id: z.string(),
  time: z.number(),
  ticket: z.string(),
  symbol: z.string(),
  side: z.union([z.literal(1), z.literal(-1)]),
  kind: z.enum(["open", "close"]),
  lots: z.number(),
  requested: z.number().nullable(),
  fill: z.number().nullable(),
  spread: z.number().nullable(),
  /** Age of the price the fill used, in ms: how stale the quote was when the order went in. */
  quoteAgeMs: z.number().nullable(),
  status: z.enum(["filled", "rejected"]),
  note: z.string(),
});
export type Order = z.infer<typeof order>;
const mod = z.object({
  time: z.number(),
  ticket: z.string(),
  symbol: z.string(),
  change: z.enum(["Stop-loss", "Take-profit"]),
  from: z.number().nullable(),
  to: z.number().nullable(),
});
export const execStore = localStore("isobar.exec.v1", z.object({ orders: z.array(order), mods: z.array(mod) }), {
  orders: [],
  mods: [],
});
export function logOrder(o: Omit<Order, "id" | "time">) {
  execStore.set((e) => ({
    ...e,
    orders: [{ ...o, id: crypto.randomUUID(), time: Date.now() }, ...e.orders].slice(0, 500),
  }));
}
export function logMod(m: Omit<z.infer<typeof mod>, "time">) {
  execStore.set((e) => ({ ...e, mods: [{ ...m, time: Date.now() }, ...e.mods].slice(0, 300) }));
}

// ---------- combined view ----------

/** Paper account summary at live prices. */
export function useAccount() {
  const [desk, , ready] = deskStore.use();
  const [settings] = settingsStore.use();
  const [gs] = guardStateStore.use();
  const { instruments } = useMarketStream();
  const now = useNow();
  const prices: Prices = useMemo(
    () => ({
      XAUUSD: instruments.XAUUSD?.price ?? null,
      BTCUSD: instruments.BTCUSD?.price ?? null,
      WTOIL: instruments.WTOIL?.price ?? null,
      USTEC: instruments.USTEC?.price ?? null,
    }),
    [instruments],
  );
  const summary = useMemo(() => summarize(desk, settings, prices, now, gs), [desk, settings, prices, now, gs]);
  return { desk, settings, prices, summary, ready, now };
}
