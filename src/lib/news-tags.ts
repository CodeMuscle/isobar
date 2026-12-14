import type { NewsTag } from "./types";

const RULES: [NewsTag, RegExp][] = [
  ["XAUUSD", /\b(gold|bullion|xau|precious metals?|safe[- ]haven)\b/i],
  ["BTCUSD", /\b(bitcoin|btc|crypto(currenc(y|ies))?|spot etfs?|blockchain|stablecoins?)\b/i],
  ["WTOIL", /\b(oil|crude|wti|brent|opec\+?|barrels?|petroleum|gasoline|refiner(y|ies))\b/i],
  [
    "USTEC",
    /\b(nasdaq|tech stocks?|ndx|s&p 500|wall street|nvidia|apple|microsoft|alphabet|amazon|meta platforms|tesla|semiconductors?|chipmakers?)\b/i,
  ],
  [
    "macro",
    /\b(fed|federal reserve|fomc|powell|rate (cut|hike|decision)s?|interest rates?|inflation|cpi|pce|payrolls?|jobs report|unemployment|treasur(y|ies)|yields?|dollar|recession|gdp|tariffs?)\b/i,
  ],
];

/** Which of the dashboard's markets a headline is about, by keyword. */
export function tagNews(text: string): NewsTag[] {
  return RULES.filter(([, re]) => re.test(text)).map(([tag]) => tag);
}
