import type { NewsItem } from "./types";

export type Topic = "fed" | "powell" | "usd" | "yld" | "geo" | "inf";
export const TOPIC_LABEL: Record<Topic, string> = {
  fed: "Fed",
  powell: "Powell",
  usd: "US dollar",
  yld: "Yields",
  geo: "Geopolitics",
  inf: "Inflation",
};
const TOPIC_RX: Record<Topic, RegExp> = {
  powell: /\bpowell\b/i,
  fed: /\b(fed|fomc|federal reserve|rate cut|rate hike|interest rates?)\b/i,
  usd: /\b(dollar|greenback|dxy|usd)\b/i,
  yld: /\b(yields?|treasur(y|ies)|bonds?|10-year|2-year)\b/i,
  geo: /\b(war|conflict|attack|missile|sanction|tension|geopolit|iran|israel|ukraine|russia|china|tariff|military|strike)\w*/i,
  inf: /\b(inflation|cpi|pce|ppi|prices rose|price pressures?)\b/i,
};

// Rules of thumb for gold: cheaper money, a weaker dollar, lower yields and more risk help it.
const UP = [
  /rate cuts?|cut rates|dovish|easing|pause.*hikes?/i,
  /dollar (falls|slips|weakens|drops|slides|eases)|weaker dollar|dollar weakness/i,
  /yields? (fall|drop|slip|ease|decline|retreat)|bond rally/i,
  /(tension|conflict|war|attack|missile|escalat)/i,
  /inflation (rises|jumps|accelerates|hotter|sticky)|hotter than expected/i,
  /safe[- ]haven|record high for gold|gold (rises|jumps|climbs|gains|rallies)/i,
  /recession|slowdown|job losses|unemployment rises/i,
];
const DOWN = [
  /rate hikes?|hike rates|hawkish|tightening|higher for longer|fewer cuts/i,
  /dollar (rises|gains|strengthens|jumps|climbs|firms)|stronger dollar|strong dollar/i,
  /yields? (rise|jump|climb|surge|gain)|bond sell-?off/i,
  /(ceasefire|truce|peace|de-?escalat|trade deal|resume trade)/i,
  /inflation (cools|eases|slows)|cooler than expected/i,
  /gold (falls|drops|slides|slips|tumbles)|profit-taking/i,
  /strong jobs|payrolls (beat|surge)|robust (growth|economy)/i,
];

export interface Tagged extends NewsItem {
  topics: Topic[];
  sentiment: 1 | -1 | 0;
  why: string;
}

const WHY: Record<Topic, [string, string, string]> = {
  fed: [
    "Cheaper money lowers the cost of holding gold, which pays no interest.",
    "Tighter policy raises the cost of holding gold.",
    "No clear signal on rates.",
  ],
  powell: [
    "A softer tone on rates supports gold.",
    "A firmer tone on rates is a headwind for gold.",
    "No new signal on rates.",
  ],
  usd: [
    "A weaker dollar makes gold cheaper for buyers using other currencies.",
    "A firmer dollar weighs on gold.",
    "A flat dollar leaves gold to other drivers.",
  ],
  yld: [
    "Lower yields reduce the pull of bonds over gold.",
    "Higher yields favour bonds and the dollar over gold.",
    "Little change for yields.",
  ],
  geo: [
    "Conflict risk lifts safe-haven demand for gold.",
    "Easing tension cuts demand for safe havens.",
    "No clear change in risk.",
  ],
  inf: [
    "Higher inflation adds to gold's appeal as a store of value.",
    "Cooling inflation trims gold's hedge appeal.",
    "In-line inflation, a small effect.",
  ],
};

export function tag(n: NewsItem): Tagged | null {
  const text = `${n.headline} ${n.summary}`;
  const topics = (Object.keys(TOPIC_RX) as Topic[]).filter((t) => TOPIC_RX[t].test(text));
  const goldish = /\bgold|bullion|xau\b/i.test(text);
  if (!topics.length && !goldish) return null;
  const up = UP.some((r) => r.test(text));
  const down = DOWN.some((r) => r.test(text));
  const sentiment: 1 | -1 | 0 = up && !down ? 1 : down && !up ? -1 : 0;
  const t0 = topics[0];
  const why = t0
    ? WHY[t0][sentiment === 1 ? 0 : sentiment === -1 ? 1 : 2]
    : sentiment === 1
      ? "Supportive for gold."
      : sentiment === -1
        ? "A headwind for gold."
        : "Little direct effect on gold.";
  return { ...n, topics, sentiment, why };
}

export function drivers(items: Tagged[]) {
  return (Object.keys(TOPIC_LABEL) as Topic[])
    .map((t) => {
      const hits = items.filter((i) => i.topics.includes(t));
      if (!hits.length) return null;
      const score = hits.slice(0, 6).reduce((a, i) => a + i.sentiment, 0);
      return { topic: t, score, latest: hits[0], count: hits.length };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}
