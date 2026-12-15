import type { Candle, Timeframe } from "../types";
import { aggregate } from "./crt";
import { nyClock, nyTime } from "./clock";
import { atr } from "./indicators";
import { structure, sweeps, swings } from "./structure";
import type { Direction } from "./types";

/**
 * The three gold setups from the user's own playbook. Each one reads a higher timeframe for the
 * setup and a lower one for the entry, so the chart's bars are folded into both.
 */
export const GOLD_SETUPS = {
  mss: {
    name: "Liquidity Sweep + MSS",
    plan: "15M setup / 5M entry",
    target: "Target 1:3",
  },
  pdhl: {
    name: "Previous Day High/Low Reversal",
    plan: "15M setup / 5M entry",
    target: "Target 1:2–4",
  },
  snd: {
    name: "Supply and Demand",
    plan: "4H zones / 1H confirmation",
    target: "Target 1:2–4",
  },
} as const;

export type GoldSetupKey = keyof typeof GOLD_SETUPS;

/** Setup timeframe and entry timeframe for each strategy, the way the plan line reads. */
export const PLAN_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.values(GOLD_SETUPS).map((s) => [s.name, `${s.plan} · ${s.target}`]),
);

/** The timeframe a strategy's entries are taken on, for charts that show its trades. */
export const ENTRY_TF: Record<string, "5m" | "15m" | "1h"> = {
  [GOLD_SETUPS.mss.name]: "5m",
  [GOLD_SETUPS.pdhl.name]: "5m",
  [GOLD_SETUPS.snd.name]: "1h",
};

export const TF_SEC: Record<Timeframe, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600 };

/** Rewards are kept between these multiples of the risk for the 1:2–4 setups. */
const MIN_R = 2;
const MAX_R = 4;
/** An entry trigger counts as fresh for this many entry bars. */
const FRESH_BARS = 6;

export interface GoldSignal {
  key: GoldSetupKey;
  /** The trigger candle's time once there is one, otherwise the setup candle's. */
  direction: Direction;
  status: "active" | "watch";
  time: number;
  /** The trigger candle's close; null while the setup waits for its lower timeframe trigger. */
  entry: number | null;
  stop: number;
  target: number | null;
  reason: string;
  confirmations: string[];
  levels: { price: number; label: string; tone: "up" | "down" | "info" | "amber" | "muted"; dashed?: boolean }[];
}

export interface PrevDay {
  high: number;
  low: number;
}

/** Bars of `size` seconds from the chart, or the chart itself when it is already that size; null when finer. */
function fold(c: Candle[], tfSec: number, size: number): Candle[] | null {
  if (tfSec === size) return c;
  if (tfSec > size || size % tfSec) return null;
  return aggregate(c, size).map(({ time, open, high, low, close }) => ({
    time: Math.floor(time / size) * size,
    open,
    high,
    low,
    close,
  }));
}

/** Folded bars whose period has ended by the latest chart bar's close. */
function closedOnly(bars: Candle[], size: number, lastEnd: number) {
  return bars.filter((b) => b.time + size <= lastEnd);
}

const lastFinite = (xs: number[]) => {
  for (let i = xs.length - 1; i >= 0; i--) if (Number.isFinite(xs[i])) return xs[i];
  return NaN;
};

const reward = (dir: Direction, entry: number, stop: number, r: number) =>
  dir === "long" ? entry + (entry - stop) * r : entry - (stop - entry) * r;

/** A target at the natural level when it gives 2R to 4R, otherwise clamped to that band. */
function clampTarget(dir: Direction, entry: number, stop: number, natural: number | null) {
  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return reward(dir, entry, stop, 3);
  const r = natural === null ? 3 : (dir === "long" ? natural - entry : entry - natural) / risk;
  return reward(dir, entry, stop, Math.min(MAX_R, Math.max(MIN_R, Number.isFinite(r) ? r : 3)));
}

/** The previous New York trading day (5 PM to 5 PM) from the chart's own bars, when they cover all of it. */
export function prevDayFromBars(c: Candle[]): PrevDay | null {
  if (!c.length) return null;
  const day = (t: number) => nyClock(t + 7 * 3600).day;
  const today = day(c[c.length - 1].time);
  const start = nyTime(today - 1, 17 * 60 - 24 * 60); // 5 PM New York on the day before the previous day
  if (c[0].time > start + 3600) return null;
  const prev = c.filter((k) => day(k.time) === today - 1);
  if (prev.length < 2) return null;
  return { high: Math.max(...prev.map((k) => k.high)), low: Math.min(...prev.map((k) => k.low)) };
}

const fmt = (n: number) => n.toFixed(2);

/**
 * Liquidity Sweep + MSS: on 15M, a wick through a swing high or low that closes back inside;
 * then on 5M, a market structure shift (a close through the last 5M swing the other way).
 * Stop beyond the sweep, target 1:3.
 */
export function liquiditySweepMss(c: Candle[], tf: Timeframe): GoldSignal[] {
  const tfSec = TF_SEC[tf];
  const last = c[c.length - 1];
  if (!last) return [];
  const lastEnd = last.time + tfSec;
  const s15 = fold(c, tfSec, 900);
  if (!s15 || s15.length < 30) return [];
  const setup = closedOnly(s15, 900, lastEnd);
  const e5 = fold(c, tfSec, 300);
  const sw = swings(setup, 2);
  const raid = sweeps(setup, sw, 2, 40).at(-1);
  if (!raid || setup.length - 1 - raid.i > 12) return [];
  const dir: Direction = raid.dir === "up" ? "long" : "short";
  const sweptAt = setup[raid.i].time + 900;
  const entryBars = e5 ?? c;
  const after = entryBars.filter((k) => k.time >= sweptAt);
  if (after.some((k) => (dir === "long" ? k.low < raid.extreme : k.high > raid.extreme))) return [];
  const a15 = lastFinite(atr(setup, 14));
  const buffer = Number.isFinite(a15) ? a15 * 0.1 : Math.abs(raid.extreme - raid.level) * 0.2;
  const stop = dir === "long" ? raid.extreme - buffer : raid.extreme + buffer;
  const price = last.close;
  const levels: GoldSignal["levels"] = [
    { price: raid.level, label: `Swept 15M ${dir === "long" ? "low" : "high"}`, tone: "amber", dashed: true },
  ];

  let shift: { kind: string; level: number; i: number } | null = null;
  if (e5) {
    const ev = structure(e5, swings(e5, 2), 2).events.find(
      (e) => e5[e.i].time >= sweptAt && e.dir === (dir === "long" ? "up" : "down"),
    );
    if (ev) shift = { kind: ev.kind, level: ev.level, i: ev.i };
  }
  const fresh = shift !== null && e5 !== null && e5.length - 1 - shift.i < FRESH_BARS;
  const entry = shift && e5 ? e5[shift.i].close : null;
  if (dir === "long" ? price <= stop : price >= stop) return [];
  const target = entry === null ? null : reward(dir, entry, stop, 3);
  if (shift) levels.push({ price: shift.level, label: "5M MSS level", tone: dir === "long" ? "up" : "down" });
  return [
    {
      key: "mss",
      direction: dir,
      status: fresh ? "active" : "watch",
      time: shift && e5 ? e5[shift.i].time : setup[raid.i].time,
      entry,
      stop,
      target,
      reason: !e5
        ? `15M ${dir === "long" ? "sell-side" : "buy-side"} liquidity at ${fmt(raid.level)} was swept. Switch to the 5M chart for the entry.`
        : shift
          ? `15M sweep of ${fmt(raid.level)}, then a 5M ${shift.kind} through ${fmt(shift.level)}. Stop beyond the sweep, target 1:3.`
          : `15M sweep of ${fmt(raid.level)}. Waiting for a 5M structure shift ${dir === "long" ? "up" : "down"}.`,
      confirmations: [
        `15M sweep of ${fmt(raid.level)}, closed back ${dir === "long" ? "above" : "below"}`,
        ...(shift ? [`5M ${shift.kind} through ${fmt(shift.level)}`] : []),
        "Target 1:3",
      ],
      levels,
    },
  ];
}

/**
 * Previous Day High/Low Reversal: on 15M, a candle trades through the previous day's high (low)
 * and closes back inside; on 5M, a structure shift the other way, or a close beyond the rejection
 * candle. Stop beyond the run, target the previous day's middle or the nearest swing, kept at 1:2 to 1:4.
 */
export function prevDayReversal(c: Candle[], tf: Timeframe, pd: PrevDay | null): GoldSignal[] {
  const tfSec = TF_SEC[tf];
  const last = c[c.length - 1];
  if (!last || !pd || !(pd.high > pd.low)) return [];
  const lastEnd = last.time + tfSec;
  const s15 = fold(c, tfSec, 900);
  if (!s15 || s15.length < 12) return [];
  const setup = closedOnly(s15, 900, lastEnd);
  const e5 = fold(c, tfSec, 300);
  const dayKey = (t: number) => nyClock(t + 7 * 3600).day;
  const today = dayKey(last.time);
  const mid = (pd.high + pd.low) / 2;
  const levels: GoldSignal["levels"] = [
    { price: pd.high, label: "PDH", tone: "info" },
    { price: pd.low, label: "PDL", tone: "info" },
  ];

  // The latest 15M rejection of either level today, within the last four hours.
  let rej: { i: number; dir: Direction; extreme: number; level: number } | null = null;
  for (let i = setup.length - 1; i >= Math.max(0, setup.length - 16); i--) {
    const b = setup[i];
    if (dayKey(b.time) !== today) break;
    if (b.high > pd.high && b.close < pd.high) {
      rej = { i, dir: "short", extreme: b.high, level: pd.high };
      break;
    }
    if (b.low < pd.low && b.close > pd.low) {
      rej = { i, dir: "long", extreme: b.low, level: pd.low };
      break;
    }
  }
  if (!rej) return [];
  const { dir } = rej;
  const rejBar = setup[rej.i];
  const after = (e5 ?? c).filter((k) => k.time >= rejBar.time + 900);
  // The run may make a new extreme on the next bars; a close beyond the level again cancels it.
  if (after.some((k) => (dir === "short" ? k.close > rej.level : k.close < rej.level))) return [];
  const extreme =
    Math.max(...[rejBar, ...after].map((k) => (dir === "short" ? k.high : -k.low))) * (dir === "short" ? 1 : -1);
  const a15 = lastFinite(atr(setup, 14));
  const buffer = Number.isFinite(a15) ? a15 * 0.1 : (pd.high - pd.low) * 0.01;
  const stop = dir === "short" ? extreme + buffer : extreme - buffer;

  let trigger: { label: string; i: number } | null = null;
  if (e5) {
    const ev = structure(e5, swings(e5, 2), 2).events.find(
      (e) => e5[e.i].time >= rejBar.time + 900 && e.dir === (dir === "long" ? "up" : "down"),
    );
    const brk = e5.findIndex(
      (k) => k.time >= rejBar.time + 900 && (dir === "short" ? k.close < rejBar.low : k.close > rejBar.high),
    );
    if (ev && (brk < 0 || ev.i <= brk)) trigger = { label: `5M ${ev.kind} through ${fmt(ev.level)}`, i: ev.i };
    else if (brk >= 0)
      trigger = {
        label: `5M close ${dir === "short" ? "below" : "above"} the rejection candle (${fmt(dir === "short" ? rejBar.low : rejBar.high)})`,
        i: brk,
      };
  }
  const price = last.close;
  if (dir === "long" ? price <= stop : price >= stop) return [];
  const entry = trigger && e5 ? e5[trigger.i].close : null;
  let target: number | null = null;
  if (entry !== null) {
    const swing = swings(setup, 2)
      .filter((s) => (dir === "short" ? s.kind === "low" && s.price < entry : s.kind === "high" && s.price > entry))
      .at(-1)?.price;
    const natural =
      dir === "short"
        ? Math.max(mid < entry ? mid : -Infinity, swing ?? -Infinity)
        : Math.min(mid > entry ? mid : Infinity, swing ?? Infinity);
    target = clampTarget(dir, entry, stop, Number.isFinite(natural) ? natural : null);
  }
  const fresh = trigger !== null && e5 !== null && e5.length - 1 - trigger.i < FRESH_BARS;
  const name = dir === "short" ? "previous day high" : "previous day low";
  return [
    {
      key: "pdhl",
      direction: dir,
      status: fresh ? "active" : "watch",
      time: trigger && e5 ? e5[trigger.i].time : rejBar.time,
      entry,
      stop,
      target,
      reason: !e5
        ? `A 15M candle ran the ${name} (${fmt(rej.level)}) and closed back inside. Switch to the 5M chart for the entry.`
        : trigger
          ? `A 15M candle ran the ${name} (${fmt(rej.level)}) and closed back inside, then the 5M chart turned. Target kept between 1:2 and 1:4.`
          : `A 15M candle ran the ${name} (${fmt(rej.level)}) and closed back inside. Waiting for the 5M chart to turn.`,
      confirmations: [
        `15M rejection of the ${name} at ${fmt(rej.level)}`,
        ...(trigger ? [trigger.label] : []),
        `Previous day range ${fmt(pd.low)}–${fmt(pd.high)}`,
      ],
      levels,
    },
  ];
}

export interface Zone {
  kind: "demand" | "supply";
  /** 4H base candle time. */
  time: number;
  /** Near edge (where price meets the zone first) and far edge (the stop side). */
  proximal: number;
  distal: number;
  touches: number;
}

/**
 * 4H supply and demand zones: a base candle followed by an impulse candle that leaves it with a
 * body of at least 1.2 ATR and closes beyond the base. A zone stays valid until a 4H candle closes
 * through its far edge.
 */
export function zones4h(z: Candle[]): Zone[] {
  const a = atr(z, 14);
  const out: Zone[] = [];
  for (let i = 1; i < z.length - 1; i++) {
    const base = z[i];
    const imp = z[i + 1];
    const v = Number.isFinite(a[i]) ? a[i] : NaN;
    if (!Number.isFinite(v)) continue;
    const body = Math.abs(imp.close - imp.open);
    if (body < v * 1.2) continue;
    let zone: Zone | null = null;
    if (imp.close > imp.open && imp.close > base.high)
      zone = {
        kind: "demand",
        time: base.time,
        proximal: Math.max(base.open, base.close),
        distal: base.low,
        touches: 0,
      };
    else if (imp.close < imp.open && imp.close < base.low)
      zone = {
        kind: "supply",
        time: base.time,
        proximal: Math.min(base.open, base.close),
        distal: base.high,
        touches: 0,
      };
    if (!zone) continue;
    let dead = false;
    for (let k = i + 2; k < z.length; k++) {
      const b = z[k];
      if (zone.kind === "demand" ? b.close < zone.distal : b.close > zone.distal) {
        dead = true;
        break;
      }
      if (zone.kind === "demand" ? b.low <= zone.proximal : b.high >= zone.proximal) zone.touches++;
    }
    if (!dead) out.push(zone);
  }
  return out;
}

/**
 * Supply and Demand: 4H zones; on 1H, price taps the zone and a candle closes back out of it
 * (a rejection). Stop beyond the zone, target the opposite zone or swing, kept at 1:2 to 1:4.
 */
export function supplyDemand(c: Candle[], tf: Timeframe): GoldSignal[] {
  const tfSec = TF_SEC[tf];
  const last = c[c.length - 1];
  if (!last) return [];
  const lastEnd = last.time + tfSec;
  const h1All = fold(c, tfSec, 3600);
  if (!h1All || h1All.length < 40) return [];
  const h1 = closedOnly(h1All, 3600, lastEnd);
  const z4 = closedOnly(
    aggregate(c, 14400).map(({ time, open, high, low, close }) => ({
      time: Math.floor(time / 14400) * 14400,
      open,
      high,
      low,
      close,
    })),
    14400,
    lastEnd,
  );
  if (z4.length < 20) return [];
  const price = last.close;
  const a4 = lastFinite(atr(z4, 14));
  if (!Number.isFinite(a4)) return [];
  const all = zones4h(z4).filter((z) => z.time >= z4[Math.max(0, z4.length - 60)].time && z.touches <= 2);
  const demand = all
    .filter((z) => z.kind === "demand" && z.distal < price && z.proximal > price - a4 * 1.5)
    .sort((x, y) => y.proximal - x.proximal)[0];
  const supply = all
    .filter((z) => z.kind === "supply" && z.distal > price && z.proximal < price + a4 * 1.5)
    .sort((x, y) => x.proximal - y.proximal)[0];
  const out: GoldSignal[] = [];
  const buffer = a4 * 0.1;
  const recent = h1.slice(-3);
  for (const z of [demand, supply]) {
    if (!z) continue;
    const dir: Direction = z.kind === "demand" ? "long" : "short";
    const lo = Math.min(z.proximal, z.distal);
    const hi = Math.max(z.proximal, z.distal);
    const tapped = recent.some((k) => k.low <= hi && k.high >= lo);
    const conf = h1
      .slice(-2)
      .reverse()
      .find((k) =>
        dir === "long"
          ? k.low <= z.proximal && k.close > z.proximal && k.close > k.open
          : k.high >= z.proximal && k.close < z.proximal && k.close < k.open,
      );
    const stop = dir === "long" ? z.distal - buffer : z.distal + buffer;
    const entry = conf ? conf.close : z.proximal;
    if (dir === "long" ? entry <= stop : entry >= stop) continue;
    const opposite = all
      .filter((o) => o.kind !== z.kind && (dir === "long" ? o.proximal > entry : o.proximal < entry))
      .sort((x, y) => (dir === "long" ? x.proximal - y.proximal : y.proximal - x.proximal))[0];
    const swing = swings(h1, 2)
      .filter((s) => (dir === "long" ? s.kind === "high" && s.price > entry : s.kind === "low" && s.price < entry))
      .at(-1)?.price;
    const target = clampTarget(dir, entry, stop, opposite?.proximal ?? swing ?? null);
    const word = z.kind === "demand" ? "Demand" : "Supply";
    out.push({
      key: "snd",
      direction: dir,
      status: conf ? "active" : "watch",
      time: conf ? conf.time : z.time,
      entry,
      stop,
      target,
      reason: conf
        ? `${word} zone ${fmt(lo)}–${fmt(hi)} on 4H was tapped and a 1H candle closed back out of it. Stop beyond the zone.`
        : tapped
          ? `Price is in the 4H ${word.toLowerCase()} zone ${fmt(lo)}–${fmt(hi)}. Waiting for a 1H rejection candle.`
          : `Price is near the 4H ${word.toLowerCase()} zone ${fmt(lo)}–${fmt(hi)}. Entry on a 1H rejection inside it.`,
      confirmations: [
        `4H ${word.toLowerCase()} zone ${fmt(lo)}–${fmt(hi)}, ${z.touches ? `tested ${z.touches}×` : "untested"}`,
        ...(conf ? ["1H rejection candle closed out of the zone"] : []),
        ...(opposite ? [`Opposite zone at ${fmt(opposite.proximal)}`] : []),
      ],
      levels: [
        { price: hi, label: `4H ${word.toLowerCase()} top`, tone: dir === "long" ? "up" : "down", dashed: true },
        { price: lo, label: `4H ${word.toLowerCase()} bottom`, tone: dir === "long" ? "up" : "down", dashed: true },
      ],
    });
  }
  return out;
}

/** All three gold setups for the chart's bars. */
export function goldSetups(c: Candle[], tf: Timeframe, prevDay?: PrevDay | null): GoldSignal[] {
  return [
    ...liquiditySweepMss(c, tf),
    ...prevDayReversal(c, tf, prevDay ?? prevDayFromBars(c)),
    ...supplyDemand(c, tf),
  ];
}
