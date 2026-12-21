import { describe, expect, it } from "vitest";
import { checkTradeRules, ideaRR, ruleBlock, DEFAULT_TRADE_RULES } from "@/lib/trade-rules";

const idea = {
  side: 1 as const,
  price: 2000,
  stop: 1990 as number | null,
  target: 2030 as number | null,
  lots: 0.5,
  multiplier: 100,
};

describe("trade rules", () => {
  it("checks nothing when every rule is off", () => {
    expect(checkTradeRules({ ...idea, stop: null, target: null }, DEFAULT_TRADE_RULES, 50_000)).toEqual([]);
  });

  it("measures reward-to-risk and risk against the balance", () => {
    expect(ideaRR(idea)).toBe(3);
    const rules = { requireStop: true, minRR: 3, maxRiskPct: 1 };
    // $500 at the stop on $50,000 is 1%: exactly at the limit passes.
    const ok = checkTradeRules(idea, rules, 50_000);
    expect(ok.every((c) => c.ok)).toBe(true);
    expect(ruleBlock(ok)).toBeNull();
    const tight = checkTradeRules(idea, rules, 40_000);
    expect(tight.find((c) => c.id === "risk")).toMatchObject({
      ok: false,
      value: "$500.00 at the stop, 1.25% of balance",
    });
  });

  it("explains the first failure in one sentence", () => {
    const out = checkTradeRules({ ...idea, stop: null }, { requireStop: true, minRR: 2, maxRiskPct: 2 }, 50_000);
    expect(out.map((c) => c.ok)).toEqual([false, false, false]);
    expect(ruleBlock(out)).toBe("Stop-loss rule failed: No stop set; the rule is every entry needs a stop");
  });

  it("treats a short the same way", () => {
    const out = checkTradeRules(
      { ...idea, side: -1, stop: 2010, target: 1985 },
      { requireStop: false, minRR: 2, maxRiskPct: 0 },
      50_000,
    );
    expect(out[0]).toMatchObject({ ok: false, value: "About 1:1.5", rule: "At least 1:2" });
  });
});
