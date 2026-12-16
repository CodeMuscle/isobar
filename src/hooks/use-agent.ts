"use client";

import { z } from "zod";
import { summarize, type Prices } from "@/lib/account";
import { AGENT_MAX_MESSAGES, proposalSchema, type AgentContext, type AgentMessage } from "@/lib/agent";
import { sequenceState } from "@/lib/sequence";
import type { InstrumentSnapshot } from "@/lib/types";
import { alertsStore, guardStateStore, guardStore, priceAlertsStore, settingsStore } from "./use-account";
import { deskStore } from "./use-desk";
import { localStore } from "./use-local";

const cardSchema = proposalSchema.and(
  z.object({
    status: z.enum(["pending", "done", "dismissed", "failed"]),
    /** What happened when the owner confirmed or dismissed it. */
    result: z.string().optional(),
  }),
);
export type Card = z.infer<typeof cardSchema>;

const chatItem = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  time: z.number(),
  tools: z.array(z.string()).optional(),
  cards: z.array(cardSchema).optional(),
  model: z.string().optional(),
});
export type ChatItem = z.infer<typeof chatItem>;

/** The conversation, kept in this browser only. */
export const agentStore = localStore("isobar.agent.v1", z.object({ items: z.array(chatItem) }), { items: [] });

export const appendChat = (item: Omit<ChatItem, "id" | "time">) =>
  agentStore.set((s) => ({
    items: [...s.items, { ...item, id: crypto.randomUUID(), time: Date.now() }].slice(-200),
  }));

export function updateCard(messageId: string, cardId: string, patch: Pick<Card, "status" | "result">) {
  agentStore.set((s) => ({
    items: s.items.map((m) =>
      m.id !== messageId ? m : { ...m, cards: m.cards?.map((c) => (c.id === cardId ? { ...c, ...patch } : c)) },
    ),
  }));
}

/**
 * The history the server sees: recent turns, with each card's outcome folded into the reply so the
 * agent knows what was confirmed.
 */
export function historyFor(items: ChatItem[]): AgentMessage[] {
  const out: AgentMessage[] = items.map((m) => {
    const notes = (m.cards ?? []).map((c) => `[Card ${c.kind}: ${c.status}${c.result ? `, ${c.result}` : ""}]`);
    return { role: m.role, content: [m.content, ...notes].filter(Boolean).join("\n").slice(0, 8000) };
  });
  const recent = out.slice(-AGENT_MAX_MESSAGES);
  // The server wants the first message to be the owner's.
  while (recent.length && recent[0].role !== "user") recent.shift();
  return recent;
}

/** A compact picture of the paper account for the agent. Nothing here leaves the owner's server. */
export function buildContext(instruments: Partial<Record<string, InstrumentSnapshot>>, now = Date.now()): AgentContext {
  const desk = deskStore.get();
  const settings = settingsStore.get();
  const guard = guardStore.get();
  const gs = guardStateStore.get();
  const prices: Prices = {};
  for (const id of ["XAUUSD", "BTCUSD", "WTOIL", "USTEC"] as const) prices[id] = instruments[id]?.price ?? null;
  const sum = summarize(desk, settings, prices, now, gs);
  const seq = guard.sequenceRule ? sequenceState(desk, now) : null;
  const strat = (s?: string) => (s ? s.slice(0, 80) : undefined);
  return {
    account: {
      startBalance: settings.startBalance,
      balance: sum.balance,
      equity: sum.equity,
      floating: sum.floating,
      bookedToday: sum.bookedToday,
      tradesToday: sum.tradesToday,
      maxTrades: settings.maxTrades,
      consecutiveLosses: sum.consecutiveLosses,
    },
    open: desk.open.slice(0, 30).map((p) => ({
      id: p.id,
      symbol: p.symbol,
      side: p.side,
      lots: p.lots,
      entry: p.entry,
      stop: p.stop,
      target: p.target,
      openedAt: p.openedAt,
      strategy: strat(p.strategy),
    })),
    closed: [...desk.closed]
      .sort((a, b) => b.closedAt - a.closedAt)
      .slice(0, 200)
      .map((c) => ({
        symbol: c.symbol,
        side: c.side,
        lots: c.lots,
        entry: c.entry,
        stop: c.stop,
        target: c.target,
        openedAt: c.openedAt,
        strategy: strat(c.strategy),
        exit: c.exit,
        pnl: c.pnl,
        closedAt: c.closedAt,
        reason: c.reason,
      })),
    guard: {
      lock: gs.lock ? gs.lock.reason.slice(0, 200) : null,
      sequenceRule: guard.sequenceRule,
      sequence: seq ? seq.detail.slice(0, 300) : null,
    },
    priceAlerts: priceAlertsStore
      .get()
      .filter((a) => !a.firedAt)
      .slice(0, 50)
      .map((a) => ({ symbol: a.symbol, direction: a.direction, price: a.price, note: a.note?.slice(0, 120) })),
    telegram: alertsStore.get().settings.telegram,
  };
}
