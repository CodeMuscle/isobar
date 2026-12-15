import { lastFinite, macd, sessionVwap, srLevels, trendScore, type Trend } from "./analysis";
import { formatNumber } from "./format";
import type { CalendarEvent, Candle } from "./types";

export type BriefTf = "15m" | "1h" | "4h" | "1d";
export const BRIEF_TFS: BriefTf[] = ["15m", "1h", "4h", "1d"];
export const TF_LABEL: Record<BriefTf, string> = { "15m": "15m", "1h": "1H", "4h": "4H", "1d": "1D" };

export interface Brief {
  price: number;
  direction: "Bullish" | "Bearish" | "Neutral";
  headline: string;
  summary: string;
  byTf: { tf: BriefTf; label: Trend["label"] | "—" }[];
  confidence: number;
  confidenceLabel: "Low" | "Moderate" | "High";
  evidence: string[];
  bull: Scenario;
  bear: Scenario;
  levels: { kind: string; price: number; note: string }[];
  indicators: { name: string; value: string; read: string }[];
  ideas: Idea[];
  avoid: string[];
  events: CalendarEvent[];
}
export interface Scenario {
  prob: number;
  trigger: string;
  targets: string;
  invalidation: string;
  note: string;
}
export interface Idea {
  side: "Buy" | "Sell";
  title: string;
  entry: string;
  stop: number;
  targets: number[];
  rr: number;
  why: string;
}

const f = (v: number) => formatNumber(v, 2);

/** A rule-based read of gold from live candles on four timeframes. Inputs only; no prediction model. */
export function buildBrief(c: Record<BriefTf, Candle[]>, events: CalendarEvent[], now: number): Brief | null {
  const h = c["1h"];
  if (h.length < 60) return null;
  const price = h[h.length - 1].close;
  const t = Object.fromEntries(BRIEF_TFS.map((k) => [k, trendScore(c[k])])) as Record<BriefTf, Trend | null>;
  const th = t["1h"]!;
  const weights: Record<BriefTf, number> = { "15m": 0.5, "1h": 1, "4h": 1, "1d": 1 };
  const total = BRIEF_TFS.reduce((a, k) => a + (t[k] ? t[k]!.score * weights[k] : 0), 0);
  const max = BRIEF_TFS.reduce((a, k) => a + (t[k] ? 6 * weights[k] : 0), 0);
  const lean = max ? total / max : 0; // −1…+1
  const labels = BRIEF_TFS.map((k) => t[k]?.label).filter(Boolean) as Trend["label"][];
  const agree = labels.length > 0 && labels.every((l) => l === labels[0]) && labels[0] !== "Neutral";
  const direction: Brief["direction"] = lean > 0.25 ? "Bullish" : lean < -0.25 ? "Bearish" : "Neutral";

  const sr = srLevels(h, price, 3);
  const r1 = sr.filter((s) => s.kind === "resistance").pop()?.price ?? price + th.atr * 1.5;
  const rs = sr
    .filter((s) => s.kind === "resistance")
    .map((s) => s.price)
    .sort((a, b) => a - b);
  const ss = sr
    .filter((s) => s.kind === "support")
    .map((s) => s.price)
    .sort((a, b) => b - a);
  const s1 = ss[0] ?? price - th.atr * 1.5;
  const r2 = rs[1] ?? r1 + th.atr * 1.5;
  const s2 = ss[1] ?? s1 - th.atr * 1.5;
  const vw = lastFinite(sessionVwap(h));
  const m = macd(h.map((k) => k.close));

  const confidence = Math.round(Math.min(90, Math.max(20, 35 + Math.abs(lean) * 45 + (agree ? 10 : 0))));
  const pBull = Math.round(Math.min(80, Math.max(20, 50 + lean * 30)));

  const hiEvents = events
    .filter(
      (e) =>
        e.time > now &&
        e.time - now < 5 * 864e5 &&
        (e.impact === "high" || e.impact === "medium") &&
        e.currency === "USD",
    )
    .sort((a, b) => a.time - b.time)
    .slice(0, 6);
  const soon = hiEvents.find((e) => e.impact === "high" && e.time - now < 2 * 3600_000);

  const avoid: string[] = [];
  if (!agree && labels.length > 1)
    avoid.push(
      `The timeframes disagree: ${BRIEF_TFS.filter((k) => t[k])
        .map((k) => `${TF_LABEL[k]} reads ${t[k]!.label.toLowerCase()}`)
        .join(", ")}.`,
    );
  if (soon) avoid.push(`${soon.title} is due within two hours; spreads widen and moves can reverse.`);
  if (th.rsi > 70) avoid.push(`1H RSI is ${th.rsi.toFixed(1)}, stretched: chasing longs here risks buying the top.`);
  if (th.rsi < 30) avoid.push(`1H RSI is ${th.rsi.toFixed(1)}, stretched: chasing shorts here risks selling the low.`);
  if (r1 - price < th.atr * 0.4 && s1 > 0 && price - s1 < th.atr * 0.4)
    avoid.push("Price is boxed between nearby support and resistance, so there is little room to a target.");

  const evidence = [
    `${BRIEF_TFS.filter((k) => t[k])
      .map((k) => `${TF_LABEL[k]} scores ${t[k]!.score > 0 ? "+" : t[k]!.score < 0 ? "−" : ""}${Math.abs(t[k]!.score)}`)
      .join(", ")} of 6 on six trend and momentum checks.`,
    `Price is ${f(Math.abs(price - th.ema200))} ${price >= th.ema200 ? "above" : "below"} the 1H EMA 200.`,
    `RSI 14 is ${th.rsi.toFixed(1)} and the MACD histogram is ${th.macdHist >= 0 ? "positive" : "negative"} (${f(th.macdHist)}).`,
    `R1 is ${f(r1 - price)} away and S1 is ${f(price - s1)} away, against a 1H ATR of ${f(th.atr)}.`,
  ];

  const summary = `Gold is at ${f(price)}, ${price >= th.ema20 ? "above" : "below"} its 1H EMA 20 (${f(th.ema20)}) and ${
    price >= th.ema200 ? "above" : "below"
  } the 1H EMA 200 (${f(th.ema200)}). RSI 14 reads ${th.rsi.toFixed(1)} and the MACD histogram is ${
    th.macdHist >= 0 ? "positive" : "negative"
  }. The nearest resistance is ${f(r1)} and the nearest support is ${f(s1)}.`;

  const buyStop = s1 - th.atr * 0.6;
  const sellStop = r1 + th.atr * 0.6;
  const rrBuy = (r1 - s1) / Math.max(1e-9, s1 - buyStop);
  const rrSell = (r1 - s1) / Math.max(1e-9, sellStop - r1);

  return {
    price,
    direction,
    headline:
      direction === "Neutral"
        ? agree
          ? "No clear direction yet"
          : "No clear direction: the timeframes disagree"
        : `${direction} lean${agree ? ", with every timeframe agreeing" : ""}`,
    summary,
    byTf: BRIEF_TFS.map((k) => ({ tf: k, label: t[k]?.label ?? "—" })),
    confidence,
    confidenceLabel: confidence >= 65 ? "High" : confidence >= 40 ? "Moderate" : "Low",
    evidence,
    bull: {
      prob: pBull,
      trigger: `A 1H close above ${f(r1)}`,
      targets: `${f(r2)} → ${f(r2 + th.atr)}`,
      invalidation: `A move back below ${f(s1)}`,
      note:
        lean >= 0
          ? "This runs with the current lean."
          : "This runs against the current lean, so it needs the breakout to hold.",
    },
    bear: {
      prob: 100 - pBull,
      trigger: `A 1H close below ${f(s1)}`,
      targets: `${f(s2)} → ${f(s2 - th.atr)}`,
      invalidation: `A move back above ${f(r1)}`,
      note:
        lean <= 0
          ? "This runs with the current lean."
          : "This runs against the current lean, so it needs the breakdown to hold.",
    },
    levels: [
      { kind: "Pivot", price: th.ema200, note: "1H EMA 200" },
      ...rs
        .slice()
        .reverse()
        .map((p, i, a) => ({ kind: "Resistance", price: p, note: `R${a.length - i} · 1H swing cluster` })),
      { kind: "Pivot", price: vw, note: "Session VWAP" },
      { kind: "Price now", price, note: "" },
      ...ss.map((p, i) => ({ kind: "Support", price: p, note: `S${i + 1} · 1H swing cluster` })),
    ].sort((a, b) => b.price - a.price),
    indicators: [
      {
        name: "EMA 20 / 50",
        value: `${f(th.ema20)} / ${f(th.ema50)}`,
        read:
          th.ema20 >= th.ema50
            ? "EMA 20 above 50, so the short-term trend is up"
            : "EMA 20 below 50, so the short-term trend is down",
      },
      {
        name: "EMA 200",
        value: f(th.ema200),
        read: price >= th.ema200 ? "Price above the long-term average" : "Price below the long-term average",
      },
      {
        name: "VWAP",
        value: f(vw),
        read: price >= vw ? "Buyers have the upper hand this session" : "Sellers have the upper hand this session",
      },
      {
        name: "RSI 14",
        value: th.rsi.toFixed(1),
        read:
          th.rsi > 70
            ? "Overbought"
            : th.rsi < 30
              ? "Oversold"
              : th.rsi >= 50
                ? "Positive momentum"
                : "Negative momentum",
      },
      {
        name: "MACD 12 26 9",
        value: `${f(lastFinite(m.line))} / ${f(lastFinite(m.signal))}`,
        read: lastFinite(m.line) >= lastFinite(m.signal) ? "MACD above its signal line" : "MACD below its signal line",
      },
      { name: "ATR 14", value: f(th.atr), read: `A typical 1H candle covers about $${f(th.atr)}` },
    ],
    ideas: [
      {
        side: "Buy",
        title: "Buy a dip into support",
        entry: `${f(s1)} to ${f(s1 + th.atr * 0.5)}`,
        stop: buyStop,
        targets: [r1, r2],
        rr: rrBuy,
        why: `S1 at ${f(s1)} has held before. The stop sits under it, and the first target is R1.`,
      },
      {
        side: "Sell",
        title: "Sell a rally into resistance",
        entry: `${f(r1 - th.atr * 0.5)} to ${f(r1)}`,
        stop: sellStop,
        targets: [s1, s2],
        rr: rrSell,
        why: `R1 at ${f(r1)} has capped price before. The stop sits above it, and the first target is S1.`,
      },
    ],
    avoid: avoid.length ? avoid : ["Nothing stands out against trading right now; size positions as usual."],
    events: hiEvents,
  };
}
