/**
 * Per-trade rules, checked before any paper order is placed, whoever places it.
 * Plain arithmetic on the order and the account: no model is involved, and the
 * AI assistant can only explain these results, never override them.
 */

export interface TradeRules {
  /** Every entry needs a stop. */
  requireStop: boolean;
  /** Smallest planned reward-to-risk, as the reward multiple (2 means 1:2). 0 turns the rule off. */
  minRR: number;
  /** Most of the account balance one trade may risk at its stop, in percent. 0 turns the rule off. */
  maxRiskPct: number;
}

export const DEFAULT_TRADE_RULES: TradeRules = { requireStop: false, minRR: 0, maxRiskPct: 0 };

export interface TradeIdea {
  side: 1 | -1;
  /** The price the order would fill at. */
  price: number;
  stop: number | null;
  target: number | null;
  lots: number;
  /** Units per lot (100 oz for gold). */
  multiplier: number;
}

export interface RuleCheck {
  id: "stop" | "rr" | "risk";
  label: string;
  ok: boolean;
  /** The measured value, in words. */
  value: string;
  /** The rule, in words. */
  rule: string;
}

const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ratio = (v: number) => `1:${Number(v.toFixed(v < 10 ? 1 : 0))}`;

/** Planned reward-to-risk, or null without both levels. */
export function ideaRR(t: TradeIdea): number | null {
  if (t.stop === null || t.target === null) return null;
  const risk = Math.abs(t.price - t.stop);
  return risk > 0 ? Math.abs(t.target - t.price) / risk : null;
}

/** Money lost if the stop is hit, or null without a stop. */
export const ideaRisk = (t: TradeIdea) => (t.stop === null ? null : Math.abs(t.price - t.stop) * t.lots * t.multiplier);

/** The rules that are switched on, each with its result. Rules that are off are left out. */
export function checkTradeRules(t: TradeIdea, rules: TradeRules, balance: number): RuleCheck[] {
  const out: RuleCheck[] = [];
  if (rules.requireStop)
    out.push({
      id: "stop",
      label: "Stop-loss",
      ok: t.stop !== null,
      value: t.stop === null ? "No stop set" : `Stop at ${t.stop.toFixed(2)}`,
      rule: "Every entry needs a stop",
    });
  if (rules.minRR > 0) {
    const rr = ideaRR(t);
    out.push({
      id: "rr",
      label: "Reward-to-risk",
      ok: rr !== null && rr + 1e-9 >= rules.minRR,
      value: rr === null ? "Needs both a stop and a target" : `About ${ratio(rr)}`,
      rule: `At least ${ratio(rules.minRR)}`,
    });
  }
  if (rules.maxRiskPct > 0) {
    const risk = ideaRisk(t);
    const pct = risk !== null && balance > 0 ? (risk / balance) * 100 : null;
    out.push({
      id: "risk",
      label: "Risk per trade",
      ok: pct !== null && pct <= rules.maxRiskPct + 1e-9,
      value:
        risk === null
          ? "No stop, so the risk has no limit"
          : `${money(risk)} at the stop, ${pct === null ? "—" : `${pct.toFixed(2)}%`} of balance`,
      rule: `At most ${rules.maxRiskPct}% of balance (${money((balance * rules.maxRiskPct) / 100)})`,
    });
  }
  return out;
}

/** One sentence on the first rule that fails, or null when the order passes. */
export function ruleBlock(checks: RuleCheck[]): string | null {
  const bad = checks.find((c) => !c.ok);
  return bad ? `${bad.label} rule failed: ${bad.value}; the rule is ${bad.rule.toLowerCase()}` : null;
}
