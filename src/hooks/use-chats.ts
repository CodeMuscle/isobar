"use client";

import { z } from "zod";
import { AI_PROVIDERS, type OpsContext, type TradeEvent, type TradeFocus } from "@/lib/agent";
import type { ClosedTrade, Position } from "@/lib/desk";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { agentStore, chatItemSchema, type Card, type ChatItem } from "./use-agent";
import { alertsStore, botStore, execStore } from "./use-account";
import { deskStore } from "./use-desk";
import { localStore } from "./use-local";
import { runnerStore } from "./use-runner";

/** General chat, one trade, or the app itself (feeds, AI, Telegram, the bot and the runner). */
export const CHAT_KINDS = ["general", "trade", "system"] as const;
export type ChatKind = (typeof CHAT_KINDS)[number];

const conversationSchema = z.object({
  id: z.string(),
  kind: z.enum(CHAT_KINDS),
  /** For a trade conversation: the paper trade's id, which stays the same once it closes. */
  tradeId: z.string().optional(),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  archived: z.boolean(),
  items: z.array(chatItemSchema),
});
export type Conversation = z.infer<typeof conversationSchema>;

const chatsSchema = z.object({
  conversations: z.array(conversationSchema),
  /** The general conversation the floating assistant shows. */
  current: z.string().nullable(),
  /** The provider to try first; null lets the server use its own order. */
  provider: z.enum(AI_PROVIDERS).nullable(),
});
export type Chats = z.infer<typeof chatsSchema>;

const MAX_CONVERSATIONS = 80;
const MAX_ITEMS = 200;

/** Every AI conversation, kept in this browser only (not synced: replies quote the account). */
export const chatsStore = localStore("isobar.chats.v1", chatsSchema, {
  conversations: [],
  current: null,
  provider: null,
});

/** Moves the single conversation of the first agent version into the list, once. */
export function migrateOldChat() {
  const old = agentStore.get().items;
  if (!old.length) return;
  const at = old[0].time;
  chatsStore.set((s) => ({
    ...s,
    conversations: [
      {
        id: crypto.randomUUID(),
        kind: "general",
        title: titleFrom(old.find((m) => m.role === "user")?.content ?? "Earlier conversation"),
        createdAt: at,
        updatedAt: old[old.length - 1].time,
        archived: false,
        items: old,
      },
      ...s.conversations,
    ],
  }));
  agentStore.set({ items: [] });
}

const titleFrom = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || "New conversation";
};

const trim = (list: Conversation[]) => {
  if (list.length <= MAX_CONVERSATIONS) return list;
  // Drop the oldest archived ones first, then the oldest of the rest.
  const sorted = [...list].sort((a, b) => Number(a.archived) - Number(b.archived) || b.updatedAt - a.updatedAt);
  return sorted.slice(0, MAX_CONVERSATIONS);
};

/** What this browser recorded about the bot, the runner, alerts and refused orders, for a system conversation. */
export function buildOps(): OpsContext {
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const line = (x: { time: number; level: "info" | "warn" | "error"; msg: string }) => ({
    time: x.time,
    level: x.level,
    msg: clip(x.msg, 300),
  });
  const bot = botStore.get();
  const runner = runnerStore.get();
  return {
    bot: { status: bot.status, autoTrade: bot.autoTrade, log: bot.log.slice(0, 40).map(line) },
    runner: { on: runner.on, log: runner.log.slice(0, 40).map(line) },
    alerts: alertsStore
      .get()
      .items.slice(0, 40)
      .map((a) => ({ time: a.time, type: a.type, message: clip(a.message, 300), telegram: a.tg })),
    refused: execStore
      .get()
      .orders.filter((o) => o.status === "rejected")
      .slice(0, 20)
      .map((o) => ({ time: o.time, symbol: o.symbol.slice(0, 10), note: clip(o.note, 300) })),
  };
}

export function newConversation(kind: ChatKind, opts: { tradeId?: string; title?: string } = {}): string {
  const id = crypto.randomUUID();
  const now = Date.now();
  chatsStore.set((s) => ({
    ...s,
    current: kind === "general" ? id : s.current,
    conversations: trim([
      {
        id,
        kind,
        tradeId: opts.tradeId,
        title: opts.title ?? "New conversation",
        createdAt: now,
        updatedAt: now,
        archived: false,
        items: [],
      },
      ...s.conversations,
    ]),
  }));
  return id;
}

export const getConversation = (id: string | null) =>
  id ? (chatsStore.get().conversations.find((c) => c.id === id) ?? null) : null;

/** The latest conversation about a trade, made if there is none. */
export function conversationForTrade(tradeId: string, title: string): string {
  const found = chatsStore
    .get()
    .conversations.filter((c) => c.kind === "trade" && c.tradeId === tradeId && !c.archived)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return found?.id ?? newConversation("trade", { tradeId, title });
}

const patch = (id: string, fn: (c: Conversation) => Conversation) =>
  chatsStore.set((s) => ({ ...s, conversations: s.conversations.map((c) => (c.id === id ? fn(c) : c)) }));

export function appendTo(id: string, item: Omit<ChatItem, "id" | "time">) {
  const now = Date.now();
  patch(id, (c) => ({
    ...c,
    // A general conversation is named after its first question.
    title: c.kind !== "trade" && !c.items.length && item.role === "user" ? titleFrom(item.content) : c.title,
    updatedAt: now,
    items: [...c.items, { ...item, id: crypto.randomUUID(), time: now }].slice(-MAX_ITEMS),
  }));
}

export function updateCardIn(id: string, messageId: string, cardId: string, p: Pick<Card, "status" | "result">) {
  patch(id, (c) => ({
    ...c,
    items: c.items.map((m) =>
      m.id !== messageId ? m : { ...m, cards: m.cards?.map((x) => (x.id === cardId ? { ...x, ...p } : x)) },
    ),
  }));
}

export const renameConversation = (id: string, title: string) =>
  patch(id, (c) => ({ ...c, title: title.trim().slice(0, 80) || c.title }));
export const archiveConversation = (id: string, archived: boolean) => patch(id, (c) => ({ ...c, archived }));
export const deleteConversation = (id: string) =>
  chatsStore.set((s) => ({
    ...s,
    current: s.current === id ? null : s.current,
    conversations: s.conversations.filter((c) => c.id !== id),
  }));

/** Finds a trade by id, open or closed. */
export function findTrade(id: string): { trade: Position | ClosedTrade; status: "open" | "closed" } | null {
  const desk = deskStore.get();
  const open = desk.open.find((p) => p.id === id);
  if (open) return { trade: open, status: "open" };
  const closed = desk.closed.find((c) => c.id === id);
  return closed ? { trade: closed, status: "closed" } : null;
}

export const tradeTitle = (t: Position) =>
  `${t.side > 0 ? "Buy" : "Sell"} ${t.symbol} at ${formatNumber(t.entry, instrumentMeta(t.symbol).decimals)}`;

const ORIGIN: Record<string, string> = {
  desk: "by hand on the desk",
  bot: "by the algo bot",
  manual: "by hand in the journal",
  import: "from an imported file",
  sizing: "from the risk sizing page",
  signal: "from a signal card",
  mt5: "from MetaTrader 5",
  agent: "from an AI agent card you confirmed",
  strategy: "by the strategy runner",
};
const REASON: Record<string, string> = {
  stop: "the stop was hit",
  target: "the target was hit",
  manual: "closed by hand",
  kill: "closed by the kill switch",
  rule: "closed by the trade sequence rule",
  import: "closed in the imported record",
};

/**
 * Everything recorded about one trade, for the AI. Only stored facts go in: the runner's and bot's log
 * lines from around the entry and exit, and the trade's own fields.
 */
export function buildTradeFocus(trade: Position | ClosedTrade, status: "open" | "closed"): TradeFocus {
  const d = instrumentMeta(trade.symbol).decimals;
  const f = (v: number | null) => (v === null ? "none" : formatNumber(v, d));
  const closed = status === "closed" ? (trade as ClosedTrade) : null;
  const events: TradeEvent[] = [
    {
      time: trade.openedAt,
      text: `Opened ${trade.side > 0 ? "buy" : "sell"} ${trade.lots.toFixed(2)} lot at ${f(trade.entry)} ${
        ORIGIN[trade.origin ?? "desk"] ?? ""
      }; stop ${f(trade.stop)}, target ${f(trade.target)}.`,
    },
  ];
  const near = (time: number, from: number, to: number) => time >= from - 120_000 && time <= to + 120_000;
  const logs = [
    ...runnerStore.get().log.map((l) => ({ ...l, who: "Runner" })),
    ...botStore.get().log.map((l) => ({ ...l, who: "Bot" })),
  ].filter((l) => near(l.time, trade.openedAt, trade.openedAt) && (!trade.strategy || l.msg.includes(trade.strategy)));
  for (const l of logs.slice(0, 10)) events.push({ time: l.time, text: `${l.who} log: ${l.msg}`.slice(0, 300) });
  if (closed)
    events.push({
      time: closed.closedAt,
      text: `Closed at ${f(closed.exit)}: ${REASON[closed.reason ?? "manual"] ?? closed.reason}. P&L ${
        closed.pnl >= 0 ? "+" : "−"
      }$${formatNumber(Math.abs(closed.pnl), 2)}.`,
    });
  if (trade.note) events.push({ time: trade.openedAt, text: `Note: ${trade.note}`.slice(0, 300) });
  return {
    kind: "trade",
    trade: {
      id: trade.id.slice(0, 64),
      symbol: trade.symbol,
      side: trade.side,
      lots: trade.lots,
      entry: trade.entry,
      stop: trade.stop,
      target: trade.target,
      openedAt: trade.openedAt,
      strategy: trade.strategy?.slice(0, 80),
      status,
      tf: trade.tf?.slice(0, 10),
      origin: trade.origin,
      note: trade.note?.slice(0, 300),
      exit: closed?.exit,
      pnl: closed?.pnl,
      closedAt: closed?.closedAt,
      reason: closed?.reason,
      multiplier: instrumentMeta(trade.symbol).lotMultiplier,
    },
    events: events.sort((a, b) => a.time - b.time).slice(0, 40),
  };
}

// ---------- which trade's detail is open ----------

let openTradeId: string | null = null;
const tradeListeners = new Set<() => void>();

/** Opens a trade's detail and its AI conversation, from anywhere in the app. */
export function openTradeDetail(id: string | null) {
  openTradeId = id;
  tradeListeners.forEach((l) => l());
}
export const tradeDetail = {
  get: () => openTradeId,
  subscribe: (cb: () => void) => {
    tradeListeners.add(cb);
    return () => void tradeListeners.delete(cb);
  },
};
