"use client";

import type { Position } from "@/lib/desk";
import { levelsText } from "@/lib/tp-levels";
import { validateLevels } from "@/lib/desk";
import { isUsable } from "@/lib/freshness";
import { instrumentMeta } from "@/lib/instruments";
import { pnlAt, summarize } from "@/lib/account";
import { checkTradeRules, ruleBlock, type RuleCheck } from "@/lib/trade-rules";
import type { FeedState, InstrumentSnapshot } from "@/lib/types";
import { formatNumber } from "@/lib/format";
import { PAPER_LOTS, sequenceState } from "@/lib/sequence";
import { guardStateStore, guardStore, logOrder, pushAlert, settingsStore } from "./use-account";
import { managePlan } from "@/lib/plan-manage";
import { closePaper, deskStore, openPaper, updatePaper } from "./use-desk";

/** `lots` is optional: every paper trade opens at PAPER_LOTS. */
export type OpenRequest = Omit<Position, "id" | "openedAt" | "entry" | "lots"> & {
  lots?: number;
  requested?: number | null;
};

/** Why the trade sequence rule blocks a new paper trade right now, or null. */
export function sequenceBlock(now = Date.now()): string | null {
  if (!guardStore.get().sequenceRule) return null;
  const s = sequenceState(deskStore.get(), now);
  return s.allowNew ? null : `Trade sequence rule: ${s.detail}`;
}

/** The per-trade rules that are on, checked for an order at this price. Deterministic; the AI can't change them. */
export function tradeRuleChecks(
  req: Pick<OpenRequest, "symbol" | "side" | "stop" | "target">,
  price: number,
  now: number,
  lots = PAPER_LOTS,
): RuleCheck[] {
  const balance = summarize(deskStore.get(), settingsStore.get(), {}, now).balance;
  return checkTradeRules(
    {
      side: req.side,
      price,
      stop: req.stop,
      target: req.target,
      lots,
      multiplier: instrumentMeta(req.symbol).lotMultiplier,
    },
    guardStore.get().rules,
    balance,
  );
}

/** Why the per-trade rules refuse an order at this price, or null. */
export const tradeRuleBlock = (
  req: Pick<OpenRequest, "symbol" | "side" | "stop" | "target">,
  price: number,
  lots = PAPER_LOTS,
) => ruleBlock(tradeRuleChecks(req, price, Date.now(), lots));

/** A risk lock or a pause stops every new entry, manual ones included. */
export function lockBlock(): string | null {
  const gs = guardStateStore.get();
  if (gs.lock) return `Risk lock: ${gs.lock.reason}. Reset it on the Risk guard page.`;
  if (gs.paused) return "New entries are paused on the Risk guard page";
  return null;
}

/** Lots for a dollar risk, rounded down to 0.01 (0 when the stop distance is zero). */
export function lotsFor(riskUsd: number, entry: number, stop: number, symbol: Position["symbol"]): number {
  const perLot = Math.abs(entry - stop) * instrumentMeta(symbol).lotMultiplier;
  return perLot > 0 ? Math.floor((riskUsd / perLot) * 100) / 100 : 0;
}

/**
 * Opens a paper trade at the live price and records it like a broker fill would be:
 * the order log, the alert center and the position list all see it.
 */
export function executeOpen(
  req: OpenRequest,
  snap: InstrumentSnapshot | undefined,
  state: FeedState,
  /** The strategy runner has its own per-strategy rule instead of the account's sequence rule. */
  opts: {
    ignoreSequence?: boolean;
    /** A desk plan's risk-sized lots, in place of the fixed paper size. */
    lots?: number;
    /** A desk plan's management, measured from the fill. */
    manage?: (fill: number, lots: number) => Position["manage"];
  } = {},
): { ok: true; position: Position } | { ok: false; error: string } {
  const meta = instrumentMeta(req.symbol);
  const lots = opts.lots ?? PAPER_LOTS;
  req = { ...req, lots };
  const price = snap?.price ?? null;
  const reject = (error: string) => {
    logOrder({
      ticket: "—",
      symbol: req.symbol,
      side: req.side,
      kind: "open",
      lots,
      requested: req.requested ?? price,
      fill: null,
      spread: snap?.spread ?? null,
      quoteAgeMs: null,
      status: "rejected",
      note: error,
    });
    return { ok: false as const, error };
  };
  if (price === null || !isUsable(state) || state === "closed")
    return reject("No live price: market closed or feed down");
  const bad = validateLevels(req.side, price, req.stop, req.target);
  if (bad) return reject(bad);
  const locked = lockBlock();
  if (locked) return reject(locked);
  const rules = tradeRuleBlock(req, price, lots);
  if (rules) return reject(rules);
  const seq = opts.ignoreSequence ? null : sequenceBlock();
  if (seq) return reject(seq);
  const { requested, ...rest } = req;
  const manage = opts.manage?.(price, lots);
  const position = openPaper({ ...rest, lots, entry: price, ...(manage ? { manage } : {}) });
  logOrder({
    ticket: position.id.slice(0, 8),
    symbol: req.symbol,
    side: req.side,
    kind: "open",
    lots,
    requested: requested ?? price,
    fill: price,
    spread: snap?.spread ?? null,
    quoteAgeMs: snap?.updatedAt ? Math.max(0, Date.now() - snap.updatedAt) : null,
    status: "filled",
    note:
      req.origin === "bot"
        ? "Bot"
        : req.origin === "agent"
          ? "Agent"
          : req.origin === "strategy"
            ? `Runner: ${req.strategy ?? ""}`
            : "Manual",
  });
  pushAlert(
    "entry",
    `Entry executed: ${req.side > 0 ? "BUY" : "SELL"} ${lots.toFixed(2)} ${req.symbol} at ${formatNumber(price, meta.decimals)}${position.strategy ? ` (${position.strategy})` : ""}. ${levelsText(position, meta.decimals)}`,
  );
  return { ok: true, position };
}

export function executeClose(
  p: Position,
  snap: InstrumentSnapshot | undefined,
  reason: "manual" | "stop" | "target" | "kill" | "rule" | "time",
  at?: number,
) {
  const price = at ?? snap?.price ?? null;
  if (price === null) return null;
  // A desk plan that already took half off adds that profit to the close.
  const pnl = pnlAt(p, price) + (p.manage?.banked ?? 0);
  const closed = closePaper(p.id, price, pnl, reason);
  if (!closed) return null;
  const meta = instrumentMeta(p.symbol);
  logOrder({
    ticket: p.id.slice(0, 8),
    symbol: p.symbol,
    side: (p.side * -1) as 1 | -1,
    kind: "close",
    lots: p.lots,
    requested: price,
    fill: price,
    spread: snap?.spread ?? null,
    quoteAgeMs: snap?.updatedAt ? Math.max(0, Date.now() - snap.updatedAt) : null,
    status: "filled",
    note:
      reason === "stop"
        ? "Stop-loss"
        : reason === "target"
          ? "Take-profit"
          : reason === "kill"
            ? "Emergency close"
            : reason === "rule"
              ? "Sequence rule"
              : reason === "time"
                ? "Time exit"
                : "Manual",
  });
  const sign = pnl >= 0 ? "+" : "−";
  const money = `${sign}$${formatNumber(Math.abs(pnl), 2)}`;
  if (reason === "stop")
    pushAlert(
      "stop",
      `Stop-loss hit: ${p.symbol} ${p.lots.toFixed(2)} lot closed at ${formatNumber(price, meta.decimals)}, ${money}`,
    );
  if (reason === "rule")
    pushAlert(
      "rule",
      `Sequence rule closed ${p.symbol} ${p.lots.toFixed(2)} lot at ${formatNumber(price, meta.decimals)}, ${money}`,
    );
  if (reason === "time")
    pushAlert(
      "manage",
      `${p.strategy ?? p.symbol}: closed at the New York close, ${formatNumber(price, meta.decimals)}, ${money}`,
    );
  if (reason === "target")
    pushAlert(
      "target",
      `Take-profit hit: ${p.symbol} ${p.lots.toFixed(2)} lot closed at ${formatNumber(price, meta.decimals)}, ${money}`,
    );
  return closed;
}

/**
 * A desk plan's trade on a live price: the New York close exit, the stop, half off at 2R and the trailing
 * stop, in that order. Run on every price update by the leader tab.
 */
export function managePlanTick(p: Position, snap: InstrumentSnapshot | undefined, price: number, now: number) {
  const step = managePlan(p, { open: price, high: price, low: price, close: price }, now);
  const meta = instrumentMeta(p.symbol);
  if (step.partial) {
    logOrder({
      ticket: p.id.slice(0, 8),
      symbol: p.symbol,
      side: (p.side * -1) as 1 | -1,
      kind: "close",
      lots: step.partial.lots,
      requested: step.partial.price,
      fill: step.partial.price,
      spread: snap?.spread ?? null,
      quoteAgeMs: snap?.updatedAt ? Math.max(0, Date.now() - snap.updatedAt) : null,
      status: "filled",
      note: "Half off at 2R",
    });
    pushAlert(
      "manage",
      `${p.strategy ?? p.symbol}: half (${step.partial.lots.toFixed(2)} lot) taken at ${formatNumber(step.partial.price, meta.decimals)}, +$${formatNumber(step.partial.pnl, 2)}. Stop to entry; the rest trails.`,
    );
  }
  if (step.exit) {
    executeClose(step.next, snap, step.exit.reason, step.exit.price);
    return;
  }
  if (step.partial || step.moved)
    updatePaper(p.id, {
      lots: step.next.lots,
      stop: step.next.stop,
      target: step.next.target,
      manage: step.next.manage,
    });
}
