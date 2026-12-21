/**
 * Discipline indicators: measurable differences between what was done and the configured rules.
 * Nothing here judges motive. Each indicator counts events that the records show, and each item
 * points at the trade or order it came from.
 */
import { primarySession, SESSION_LABEL, type Guard, type SessionKey } from "./account";
import type { ClosedTrade, Position } from "./desk";
import { instrumentMeta } from "./instruments";
import { istDayStart } from "./time";
import { checkTradeRules, ruleBlock } from "./trade-rules";

export const QUICK_REENTRY_MS = 15 * 60_000;
export const LOSS_RUN = 3;
const AUTOMATED = new Set(["bot", "strategy"]);

export interface StopMod {
  time: number;
  ticket: string;
  change: "Stop-loss" | "Take-profit";
  from: number | null;
  to: number | null;
}

export interface Refusal {
  time: number;
  text: string;
}

export interface DisciplineItem {
  time: number;
  text: string;
  /** The trade it is about, when there is one. */
  tradeId?: string;
}

export type IndicatorId =
  "rules" | "session" | "refused" | "stopWidened" | "overCap" | "quickReentry" | "stacked" | "manualClose" | "lossRun";

export interface Indicator {
  id: IndicatorId;
  label: string;
  /** What is counted, in one sentence. */
  measure: string;
  count: number;
  items: DisciplineItem[];
  /** Why there is nothing to count (for example, no rule set). */
  off?: string;
}

export interface DisciplineInput {
  open: Position[];
  closed: ClosedTrade[];
  mods: StopMod[];
  refusals: Refusal[];
  guard: Guard;
  startBalance: number;
  maxTrades: number;
  from: number;
  to: number;
}

type Trade = Position & Partial<Pick<ClosedTrade, "exit" | "pnl" | "closedAt" | "reason">>;

const sideWord = (t: Pick<Position, "side">) => (t.side > 0 ? "long" : "short");
const name = (t: Trade) => `${t.symbol} ${sideWord(t)}${t.strategy ? ` (${t.strategy})` : ""}`;
const px = (v: number) => v.toFixed(2);

export function discipline(input: DisciplineInput): Indicator[] {
  const { guard, from, to } = input;
  const all: Trade[] = [...input.closed, ...input.open].sort((a, b) => a.openedAt - b.openedAt);
  const inRange = all.filter((t) => t.openedAt >= from && t.openedAt <= to);
  const closedSorted = [...input.closed].sort((a, b) => a.closedAt - b.closedAt);
  const byTicket = new Map(all.map((t) => [t.id.slice(0, 8), t]));

  /** Realised balance just before a moment. */
  const balanceAt = (ms: number) =>
    input.startBalance + closedSorted.filter((c) => c.closedAt < ms).reduce((a, c) => a + c.pnl, 0);

  const out: Indicator[] = [];

  // 1. Entries that break the per-trade rules as they are set now.
  const r = guard.rules;
  const anyRule = r.requireStop || r.minRR > 0 || r.maxRiskPct > 0;
  const ruleItems: DisciplineItem[] = [];
  if (anyRule)
    for (const t of inRange) {
      if (t.origin === "import" || t.origin === "mt5") continue;
      const why = ruleBlock(
        checkTradeRules(
          {
            side: t.side,
            price: t.entry,
            stop: t.stop,
            target: t.target,
            lots: t.lots,
            multiplier: instrumentMeta(t.symbol).lotMultiplier,
          },
          r,
          balanceAt(t.openedAt),
        ),
      );
      if (why) ruleItems.push({ time: t.openedAt, text: `${name(t)} at ${px(t.entry)}: ${why}`, tradeId: t.id });
    }
  out.push({
    id: "rules",
    label: "Entries outside the trade rules",
    measure: "Entries whose stop, reward-to-risk or risk at entry fail the trade rules as they are set now.",
    count: ruleItems.length,
    items: ruleItems,
    off: anyRule ? undefined : "No trade rules are switched on. Set them on the Risk guard page.",
  });

  // 2. Entries in a session the guard doesn't allow.
  const allowed = (k: SessionKey | "overlap") =>
    k === "overlap" ? guard.sessions.london || guard.sessions.newyork : guard.sessions[k];
  const sessItems = inRange
    .filter((t) => t.origin !== "import" && t.origin !== "mt5")
    .map((t) => ({ t, k: primarySession(t.openedAt) }))
    .filter(({ k }) => !allowed(k))
    .map(({ t, k }) => ({
      time: t.openedAt,
      text: `${name(t)} opened during ${SESSION_LABEL[k]}, which the risk guard doesn't allow`,
      tradeId: t.id,
    }));
  out.push({
    id: "session",
    label: "Entries outside allowed sessions",
    measure: "Entries opened in a session switched off in the risk guard.",
    count: sessItems.length,
    items: sessItems,
  });

  // 3. Orders the checks refused or skipped.
  const refused = input.refusals.filter((x) => x.time >= from && x.time <= to).sort((a, b) => b.time - a.time);
  out.push({
    id: "refused",
    label: "Orders refused or skipped by checks",
    measure:
      "Orders the risk guard, the trade rules or the sequence rule stopped. These are the checks working, not mistakes.",
    count: refused.length,
    items: refused.map((x) => ({ time: x.time, text: x.text })),
  });

  // 4. Stops moved further from entry, or taken off.
  const widened: DisciplineItem[] = [];
  for (const m of input.mods) {
    if (m.change !== "Stop-loss" || m.time < from || m.time > to) continue;
    const t = byTicket.get(m.ticket);
    if (!t) continue;
    if (m.to === null && m.from !== null)
      widened.push({ time: m.time, text: `${name(t)}: stop at ${px(m.from)} removed`, tradeId: t.id });
    else if (m.from !== null && m.to !== null && (m.to - m.from) * t.side < 0)
      widened.push({
        time: m.time,
        text: `${name(t)}: stop moved from ${px(m.from)} to ${px(m.to)}, further from entry ${px(t.entry)}`,
        tradeId: t.id,
      });
  }
  out.push({
    id: "stopWidened",
    label: "Stops widened or removed",
    measure: "Stop changes that added risk after entry. Tightening a stop isn't counted.",
    count: widened.length,
    items: widened,
  });

  // 5. Days with more entries than the daily cap.
  const perDay = new Map<number, Trade[]>();
  for (const t of inRange) {
    if (t.origin === "import" || t.origin === "mt5") continue;
    const d = istDayStart(t.openedAt);
    perDay.set(d, [...(perDay.get(d) ?? []), t]);
  }
  const over = [...perDay.entries()].filter(([, ts]) => ts.length > input.maxTrades);
  out.push({
    id: "overCap",
    label: "Days over the trade cap",
    measure: `Days with more than ${input.maxTrades} entries, the daily cap in the paper account settings.`,
    count: over.length,
    items: over.map(([d, ts]) => ({ time: d, text: `${ts.length} entries, cap ${input.maxTrades}` })),
  });

  // 6. Entries soon after a losing exit.
  const quick: DisciplineItem[] = [];
  for (const t of inRange) {
    const loss = closedSorted
      .filter((c) => c.pnl < 0 && c.closedAt <= t.openedAt && t.openedAt - c.closedAt <= QUICK_REENTRY_MS)
      .pop();
    if (loss && loss.id !== t.id)
      quick.push({
        time: t.openedAt,
        text: `${name(t)} opened ${Math.max(1, Math.round((t.openedAt - loss.closedAt) / 60_000))} min after a losing ${name(loss)}`,
        tradeId: t.id,
      });
  }
  out.push({
    id: "quickReentry",
    label: "Entries within 15 minutes of a loss",
    measure: "New entries opened less than 15 minutes after a losing trade closed.",
    count: quick.length,
    items: quick,
  });

  // 7. Positions stacked in the same direction on the same market.
  const stacked: DisciplineItem[] = [];
  for (const t of inRange) {
    const others = all.filter(
      (o) =>
        o.id !== t.id &&
        o.symbol === t.symbol &&
        o.side === t.side &&
        o.openedAt < t.openedAt &&
        (o.closedAt === undefined || o.closedAt > t.openedAt),
    );
    if (others.length)
      stacked.push({
        time: t.openedAt,
        text: `${name(t)} opened while ${others.length} other ${t.symbol} ${sideWord(t)} position${others.length === 1 ? " was" : "s were"} open`,
        tradeId: t.id,
      });
  }
  out.push({
    id: "stacked",
    label: "Stacked same-direction positions",
    measure: "Entries added while another position on the same market and side was open: the risk adds up.",
    count: stacked.length,
    items: stacked,
  });

  // 8. Automated trades closed by hand.
  const manual = input.closed
    .filter((c) => c.closedAt >= from && c.closedAt <= to && AUTOMATED.has(c.origin ?? "") && c.reason === "manual")
    .map((c) => ({
      time: c.closedAt,
      text: `${name(c)} from the ${c.origin === "bot" ? "bot" : "strategy runner"} closed by hand at ${px(c.exit)}`,
      tradeId: c.id,
    }));
  out.push({
    id: "manualClose",
    label: "Automated trades closed by hand",
    measure: "Trades the bot or a strategy opened that were closed manually instead of by stop, target or rule.",
    count: manual.length,
    items: manual,
  });

  // 9. Losing runs in the same strategy and session.
  const runs: DisciplineItem[] = [];
  const groups = new Map<string, ClosedTrade[]>();
  for (const c of closedSorted.filter((c) => c.closedAt >= from && c.closedAt <= to)) {
    const k = `${c.strategy || "Manual"} · ${SESSION_LABEL[primarySession(c.openedAt)]}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  for (const [k, cs] of groups) {
    let run: ClosedTrade[] = [];
    const flush = () => {
      if (run.length >= LOSS_RUN)
        runs.push({
          time: run[run.length - 1].closedAt,
          text: `${run.length} losses in a row: ${k}, ${run.reduce((a, c) => a + c.pnl, 0).toFixed(2)} in all`,
          tradeId: run[run.length - 1].id,
        });
      run = [];
    };
    for (const c of cs) {
      if (c.pnl < 0) run.push(c);
      else flush();
    }
    flush();
  }
  out.push({
    id: "lossRun",
    label: `${LOSS_RUN}+ losses in a row in the same setup`,
    measure: `Runs of ${LOSS_RUN} or more losing trades with the same strategy in the same session.`,
    count: runs.length,
    items: runs,
  });

  for (const i of out) i.items.sort((a, b) => b.time - a.time);
  return out;
}
