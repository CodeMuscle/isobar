import { backtest, type BtTrade } from "./backtest";
import { fold } from "./candles";
import { planBacktest } from "./plan-backtest";
import { REVIEW_COSTS, reviewOf, verdictOf, type ReviewStrategy } from "./review";
import { BASE_PARAMS, playbookStrategies } from "./rulebook";
import { ALERT_ONLY, SCANNER_NAMES } from "./strategies/catalog";
import { DEFAULT_PLAN_RULES, DESK_PLAN_NAMES, NR7, NY_OPEN_RANGE, type PlanName } from "./strategies/desk-plans";
import type { Candle } from "./types";

export interface ReviewBars {
  m5: Candle[];
  m15: Candle[];
  h1: Candle[];
}

export interface ReviewJob {
  name: string;
  group: ReviewStrategy["group"];
  traded: boolean;
  run(b: ReviewBars): Promise<BtTrade[]>;
}

/** 5M bars and the 15M and 1H bars built from them. */
export function reviewBars(m5: Candle[]): ReviewBars {
  const copy = () => m5.map((b) => ({ ...b }));
  return { m5, m15: fold(copy(), 900), h1: fold(copy(), 3600) };
}

const fresh = (c: Candle[]) => c.map((b) => ({ ...b }));

/**
 * Every strategy the review tests, each the way the app's Backtest page tests it: the desk plans with their own
 * engine on 15M bars, the gold playbook on 5M (Supply and Demand on 1H), the scanner's strategies on 15M (the
 * runner's usual timeframe), and the two backtest-only plans.
 */
export function reviewJobs(): ReviewJob[] {
  const plan = (name: PlanName, traded: boolean, group: ReviewStrategy["group"]): ReviewJob => ({
    name,
    group,
    traded,
    run: async (b) => (await planBacktest(fresh(b.m15), name, DEFAULT_PLAN_RULES, REVIEW_COSTS)).trades,
  });
  const playbook = playbookStrategies(0).map((s): ReviewJob => ({
    name: s.name,
    group: "Gold setup",
    traded: true,
    run: async (b) => {
      const tf = s.id === "playbook-snd" ? "1h" : "5m";
      const p = { ...s.versions[0].params, riskPct: REVIEW_COSTS.riskPct };
      return (await backtest(fresh(tf === "1h" ? b.h1 : b.m5), p, REVIEW_COSTS, { tf })).trades;
    },
  }));
  // Alert-only scanners never trade, so there's nothing to test.
  const scanners = SCANNER_NAMES.filter((n) => !ALERT_ONLY.has(n)).map((name): ReviewJob => ({
    name,
    group: "Scanner",
    traded: true,
    run: async (b) => {
      const p = {
        ...BASE_PARAMS,
        direction: "both" as const,
        entry: "scanner" as const,
        scanner: name,
        useTrend: false,
        useRsi: false,
        riskPct: REVIEW_COSTS.riskPct,
      };
      return (await backtest(fresh(b.m15), p, REVIEW_COSTS, { tf: "15m" })).trades;
    },
  }));
  return [
    ...DESK_PLAN_NAMES.map((n) => plan(n, true, "Desk plan")),
    plan(NY_OPEN_RANGE, false, "Backtest only"),
    plan(NR7, false, "Backtest only"),
    ...playbook,
    ...scanners,
  ];
}

/** Runs one job and measures it; a job that throws comes back switched off, with the error. */
export async function runJob(job: ReviewJob, bars: ReviewBars, now: number): Promise<ReviewStrategy> {
  const base = { name: job.name, group: job.group, traded: job.traded };
  try {
    return reviewOf(base, await job.run(bars), now);
  } catch (e) {
    const s = { ...reviewOf(base, [], now), error: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
    return { ...s, ...verdictOf(s) };
  }
}
