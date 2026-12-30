import { DESK_PLAN_NAMES } from "./desk-plans";
import { hm, inWindow, KILL_ZONES, nyClock, nyTime, SILVER_BULLETS } from "./clock";
import { aggregate, CRT_TF, crtSignals } from "./crt";
import { atr, bollinger, ema, quantile, rsi } from "./indicators";
import { equalLevels, fvgs, orderBlocks, structure, sweeps, swings, type Fvg } from "./structure";
import { PLAYBOOK_NAMES, SCANNER_NAMES } from "./catalog";
import { GOLD_SETUPS, goldSetups } from "./gold-setups";
import type { Context, Direction, Level, Setup, StrategyInput, StrategyResult } from "./types";

export type { Context, Level, Setup, StrategyResult } from "./types";
export { CRT_TF } from "./crt";

/** The user's default plan: risk 1 to make 3 when there is no structural target. */
export const DEFAULT_RR = 3;

/** Every strategy the runner trades, for pickers and analytics: the scanner's fifteen, the gold playbook, the desk plans. */
export const STRATEGY_NAMES: readonly string[] = [...SCANNER_NAMES, ...PLAYBOOK_NAMES, ...DESK_PLAN_NAMES];

const rr = (dir: Direction, entry: number, stop: number, target: number) => {
  const risk = dir === "long" ? entry - stop : stop - entry;
  const reward = dir === "long" ? target - entry : entry - target;
  return risk > 0 && reward > 0 ? reward / risk : null;
};

const rrTarget = (dir: Direction, entry: number, stop: number, r = DEFAULT_RR) =>
  dir === "long" ? entry + (entry - stop) * r : entry - (stop - entry) * r;

function make(s: Omit<Setup, "rr" | "id"> & { id?: string }): Setup {
  const r =
    s.entry !== null && s.stop !== null && s.target !== null ? rr(s.direction, s.entry, s.stop, s.target) : null;
  return { ...s, id: s.id ?? `${s.strategy}:${s.direction}:${s.time}`, rr: r };
}

const MIN_BARS = 30;

export function runStrategies({ candles: c, tf, prevDay, dailyTrend }: StrategyInput): StrategyResult {
  const empty: StrategyResult = {
    setups: [],
    levels: [],
    context: {
      trend: "range",
      htfTrend: "range",
      dailyBias: null,
      midnightOpen: null,
      killZone: null,
      nextKillZone: null,
      silverBullet: null,
      crtTimeframe: CRT_TF[tf].label,
    },
  };
  if (c.length < MIN_BARS) return empty;

  const last = c[c.length - 1];
  const price = last.close;
  const closes = c.map((k) => k.close);
  const a = atr(c, 14);
  const vol = Number.isFinite(a[a.length - 1]) ? a[a.length - 1] : last.high - last.low || price * 0.001;
  const sw = swings(c, 2);
  const st = structure(c, sw, 2);
  const gaps = fvgs(c, vol * 0.15);
  const raids = sweeps(c, sw, 2);
  const now = nyClock(last.time);
  const intraday = tf !== "1h";
  const setups: Setup[] = [];
  const levels: Level[] = [];
  const recent = (i: number, bars: number) => c.length - 1 - i <= bars;
  const buffer = vol * 0.1;

  // ---------- context ----------
  const kz = KILL_ZONES.find((z) => inWindow(now.minute, z)) ?? null;
  const nextKz = (() => {
    for (let d = 0; d < 3; d++) {
      for (const z of [...KILL_ZONES].sort((x, y) => x.from - y.from)) {
        const start = nyTime(now.day + d, z.from);
        if (start > last.time) return { name: z.name, start: start * 1000 };
      }
    }
    return null;
  })();
  const sb = SILVER_BULLETS.find((w) => inWindow(now.minute, w)) ?? null;

  // New York midnight open: the first bar at or after local midnight today.
  const midnightBar = c.find((k) => {
    const n = nyClock(k.time);
    return n.day === now.day && n.minute < 60;
  });
  const midnightOpen = intraday && midnightBar ? midnightBar.open : null;
  if (midnightOpen !== null)
    levels.push({ price: midnightOpen, label: "NY midnight open", tone: "muted", dashed: true });

  // ---------- CRT ----------
  const crtTf = CRT_TF[tf];
  const htf = aggregate(c, crtTf.seconds);
  const htfSt = structure(htf, swings(htf, 1), 1);
  if (htf.length >= 2) {
    const r = htf[htf.length - 2];
    levels.push(
      { price: r.high, label: `CRT high (${crtTf.label})`, tone: "info" },
      { price: r.low, label: `CRT low (${crtTf.label})`, tone: "info" },
      { price: (r.high + r.low) / 2, label: "CRT 50%", tone: "info", dashed: true },
    );
  }
  for (const s of crtSignals(c, htf)) {
    const conf: string[] = [
      s.dir === "short" ? `Swept the previous ${crtTf.label} high` : `Swept the previous ${crtTf.label} low`,
      s.confirmed ? `${crtTf.label} candle closed back inside the range` : "Back inside the range (candle still open)",
    ];
    const ltfShift = st.events.find((e) => e.i > s.extremeIndex && e.dir === (s.dir === "long" ? "up" : "down"));
    if (ltfShift) conf.push(`${ltfShift.kind} on ${tf} after the sweep`);
    const gap = gaps.find((g) => g.i > s.extremeIndex && g.dir === (s.dir === "long" ? "up" : "down"));
    if (gap) conf.push(`${s.dir === "long" ? "Bullish" : "Bearish"} FVG after the sweep`);
    if (kz) conf.push(`In the ${kz.name}`);
    if (htfSt.trend === (s.dir === "long" ? "up" : "down")) conf.push(`${crtTf.label} structure agrees`);
    const stop = s.dir === "long" ? s.stop - buffer : s.stop + buffer;
    setups.push(
      make({
        strategy: "Candle Range Theory",
        family: "CRT",
        direction: s.dir,
        status: s.confirmed && (ltfShift || gap) ? "active" : "watch",
        time: c[s.extremeIndex].time,
        entry: price,
        stop,
        target: s.target,
        reason: `${crtTf.label} range ${fmt(s.range.low)}–${fmt(s.range.high)} swept ${s.dir === "short" ? "above" : "below"}; target the opposite end, first objective 50% at ${fmt(s.midpoint)}.`,
        confirmations: conf,
      }),
    );
  }

  // ---------- SMC: liquidity sweep then break of structure ----------
  const lastRaid = raids.at(-1);
  if (lastRaid && recent(lastRaid.i, 40)) {
    const dir: Direction = lastRaid.dir === "up" ? "long" : "short";
    const shift = st.events.find((e) => e.i > lastRaid.i && e.dir === lastRaid.dir);
    const stop = dir === "long" ? lastRaid.extreme - buffer : lastRaid.extreme + buffer;
    const invalid = c
      .slice(lastRaid.i + 1)
      .some((k) => (dir === "long" ? k.low < lastRaid.extreme : k.high > lastRaid.extreme));
    if (!invalid) {
      const opposite = sw
        .filter(
          (s) => s.kind === (dir === "long" ? "high" : "low") && (dir === "long" ? s.price > price : s.price < price),
        )
        .at(-1);
      const target = opposite?.price ?? rrTarget(dir, price, stop);
      setups.push(
        make({
          strategy: "Liquidity sweep + BOS",
          family: "SMC",
          direction: dir,
          status: shift ? "active" : "watch",
          time: lastRaid.time,
          entry: price,
          stop,
          target,
          reason: `${dir === "long" ? "Sell-side" : "Buy-side"} liquidity at ${fmt(lastRaid.level)} was taken and price closed back ${dir === "long" ? "above" : "below"}${shift ? `, then a ${shift.kind} confirmed` : "; waiting for a break of structure"}.`,
          confirmations: [
            `Swept ${fmt(lastRaid.level)}`,
            ...(shift ? [`${shift.kind} through ${fmt(shift.level)}`] : []),
            ...(opposite ? [`Targets the swing ${dir === "long" ? "high" : "low"} at ${fmt(opposite.price)}`] : []),
          ],
        }),
      );
    }
  }

  // ---------- FVG and inverse FVG ----------
  const live = (g: Fvg) => g.state === "open" || g.state === "tapped";
  const withTrend = gaps
    .filter((g) => live(g) && recent(g.i, 60) && (st.trend === "range" || g.dir === st.trend))
    .sort((x, y) => Math.abs(price - x.ce) - Math.abs(price - y.ce))
    .slice(0, 2);
  for (const g of withTrend) {
    const dir: Direction = g.dir === "up" ? "long" : "short";
    const insideNow = price <= g.top && price >= g.bottom;
    const stop = dir === "long" ? g.bottom - buffer * 3 : g.top + buffer * 3;
    setups.push(
      make({
        strategy: "Fair value gap retest",
        family: "SMC",
        direction: dir,
        status: insideNow ? "active" : "watch",
        time: g.time,
        entry: g.ce,
        stop,
        target: rrTarget(dir, g.ce, stop),
        reason: `${dir === "long" ? "Bullish" : "Bearish"} FVG ${fmt(g.bottom)}–${fmt(g.top)} ${g.state === "open" ? "not yet revisited" : "being tested"}; entry at its midpoint (consequent encroachment).`,
        confirmations: [
          `Gap ${fmt(g.top - g.bottom)} wide`,
          ...(st.trend !== "range" ? [`With the ${st.trend}trend`] : []),
          ...(insideNow ? ["Price is inside the gap now"] : []),
        ],
      }),
    );
    levels.push(
      {
        price: g.top,
        label: `FVG ${g.dir === "up" ? "▲" : "▼"} top`,
        tone: g.dir === "up" ? "up" : "down",
        dashed: true,
      },
      {
        price: g.bottom,
        label: `FVG ${g.dir === "up" ? "▲" : "▼"} bottom`,
        tone: g.dir === "up" ? "up" : "down",
        dashed: true,
      },
    );
  }
  const inv = gaps.filter((g) => g.state === "inverted" && recent(g.i, 40)).at(-1);
  if (inv && inv.invertedAt !== undefined) {
    // An inverted bullish gap becomes resistance (short on retest), and vice versa.
    const dir: Direction = inv.dir === "up" ? "short" : "long";
    // The retest: the first candle after the break that comes back into the gap from the other side.
    let retest = -1;
    for (let j = inv.invertedAt + 1; j < c.length; j++)
      if (dir === "short" ? c[j].high >= inv.bottom : c[j].low <= inv.top) {
        retest = j;
        break;
      }
    // Still holding: price hasn't closed back through the far side of the gap since the retest.
    const holding =
      retest >= 0 && c.slice(retest).every((k) => (dir === "short" ? k.close <= inv.top : k.close >= inv.bottom));
    // Traded on a fresh retest only: within the last two candles, as the runner catches setups.
    const fresh = holding && retest >= c.length - 3;
    const stop = dir === "long" ? inv.bottom - buffer * 3 : inv.top + buffer * 3;
    const entry = fresh ? price : inv.ce;
    if (retest < 0 || holding)
      setups.push(
        make({
          strategy: "Inverse FVG (IFVG)",
          family: "SMC",
          direction: dir,
          status: fresh ? "active" : "watch",
          // Stamped at the retest (or the break, before one), not at the gap's own candle: a setup is
          // only traded when it is new.
          time: c[retest >= 0 ? retest : inv.invertedAt].time,
          entry,
          stop,
          target: rrTarget(dir, entry, stop),
          reason: `A ${inv.dir === "up" ? "bullish" : "bearish"} FVG at ${fmt(inv.bottom)}–${fmt(inv.top)} failed (price closed through it) and now acts as ${dir === "short" ? "resistance" : "support"}.`,
          confirmations: [fresh ? "Price is retesting the inverted gap" : "Waiting for a retest"],
        }),
      );
  }

  // ---------- Order blocks ----------
  const obs = orderBlocks(c, st.events).filter((o) => recent(o.i, 80));
  const ob = obs.filter((o) => o.dir === st.trend).at(-1);
  if (ob) {
    const dir: Direction = ob.dir === "up" ? "long" : "short";
    const stop = dir === "long" ? ob.bottom - buffer : ob.top + buffer;
    // Traded on a fresh retest only: the first candle back into the block after the break, within the last two
    // candles, as the runner catches setups. Stamped at that candle, not the block's own, so it can be taken.
    const fresh = ob.tappedAt !== undefined && ob.tappedAt >= c.length - 3;
    const entry = fresh ? price : dir === "long" ? ob.top : ob.bottom;
    const inside = price <= ob.top && price >= ob.bottom;
    setups.push(
      make({
        strategy: "Order block retest",
        family: "SMC",
        direction: dir,
        status: fresh ? "active" : "watch",
        time: c[ob.tappedAt ?? ob.brokeAt].time,
        entry,
        stop,
        target: rrTarget(dir, entry, stop),
        reason: `${dir === "long" ? "Bullish" : "Bearish"} order block ${fmt(ob.bottom)}–${fmt(ob.top)}: the last opposite candle before the move that broke structure.`,
        confirmations: [
          fresh ? "First retest since the break" : ob.mitigated ? "Already tapped once" : "Waiting for a retest",
          ...(inside ? ["Price is in the block now"] : []),
        ],
      }),
    );
  }

  // ---------- Equal highs / lows ----------
  for (const e of equalLevels(
    c,
    sw.filter((s) => recent(s.i, 120)),
    vol * 0.2,
  ).slice(-4))
    levels.push({
      price: e.price,
      label: e.kind === "high" ? "Equal highs (BSL)" : "Equal lows (SSL)",
      tone: "amber",
      dashed: true,
    });

  // ---------- Fibonacci OTE ----------
  const lastHigh = sw.filter((s) => s.kind === "high").at(-1);
  const lastLow = sw.filter((s) => s.kind === "low").at(-1);
  if (lastHigh && lastLow && lastHigh.price > lastLow.price) {
    const up = lastLow.i < lastHigh.i; // leg from low to high: look for longs in the discount
    const range = lastHigh.price - lastLow.price;
    const [z1, z2, sweet] = up
      ? [lastHigh.price - range * 0.62, lastHigh.price - range * 0.79, lastHigh.price - range * 0.705]
      : [lastLow.price + range * 0.62, lastLow.price + range * 0.79, lastLow.price + range * 0.705];
    const lo = Math.min(z1, z2);
    const hi = Math.max(z1, z2);
    const dir: Direction = up ? "long" : "short";
    const legIntact = up ? price > lastLow.price : price < lastHigh.price;
    if (legIntact && range > vol * 2) {
      const inZone = price >= lo && price <= hi;
      const stop = up ? lastLow.price - buffer : lastHigh.price + buffer;
      const target = up ? lastHigh.price + range * 0.27 : lastLow.price - range * 0.27;
      setups.push(
        make({
          strategy: "Fibonacci OTE",
          family: "ICT",
          direction: dir,
          status: inZone ? "active" : "watch",
          time: (up ? lastHigh : lastLow).time,
          entry: sweet,
          stop,
          target,
          reason: `Optimal trade entry: the 62–79% retracement of the ${fmt(lastLow.price)}–${fmt(lastHigh.price)} leg, ${fmt(lo)}–${fmt(hi)}; target the −27% extension.`,
          confirmations: [
            inZone ? "Price is in the OTE zone" : `Zone ${fmt(lo)}–${fmt(hi)}`,
            `${up ? "Discount" : "Premium"} of the dealing range`,
            ...(st.trend === (up ? "up" : "down") ? ["Structure agrees"] : []),
          ],
        }),
      );
      levels.push({ price: sweet, label: "OTE 70.5%", tone: "amber", dashed: true });
    }
    levels.push({ price: (lastHigh.price + lastLow.price) / 2, label: "Equilibrium", tone: "muted", dashed: true });
  }

  // ---------- ICT session models (intraday charts) ----------
  if (intraday) {
    // Silver Bullet: an FVG formed inside the window, traded in its direction.
    if (sb) {
      const start = nyTime(now.day, sb.from);
      const g = gaps.filter((x) => x.time >= start && live(x)).at(-1);
      if (g) {
        const dir: Direction = g.dir === "up" ? "long" : "short";
        const stop = dir === "long" ? c[g.i - 1].low - buffer : c[g.i - 1].high + buffer;
        const target = sw
          .filter((s) => (dir === "long" ? s.kind === "high" && s.price > price : s.kind === "low" && s.price < price))
          .at(-1)?.price;
        setups.push(
          make({
            strategy: "ICT Silver Bullet",
            family: "ICT",
            direction: dir,
            status: "active",
            time: g.time,
            entry: g.ce,
            stop,
            target: target ?? rrTarget(dir, g.ce, stop),
            reason: `${sb.name} (${fmtNy(sb.from)}–${fmtNy(sb.to)} New York): first FVG in the window, ${fmt(g.bottom)}–${fmt(g.top)}.`,
            confirmations: [`Inside the ${sb.name}`, target ? `Draws on liquidity at ${fmt(target)}` : "Target at 1:3"],
          }),
        );
      }
    }

    // Asian range (8 PM – midnight New York) and what London did with it.
    const asiaStart = nyTime(now.day - 1, hm(20));
    const asiaEnd = nyTime(now.day, 0);
    const asia = c.filter((k) => k.time >= asiaStart && k.time < asiaEnd);
    if (asia.length >= 3 && last.time >= asiaEnd) {
      const aHi = Math.max(...asia.map((k) => k.high));
      const aLo = Math.min(...asia.map((k) => k.low));
      levels.push(
        { price: aHi, label: "Asian high", tone: "muted" },
        { price: aLo, label: "Asian low", tone: "muted" },
      );
      const after = c.filter((k) => k.time >= asiaEnd);
      const tookHigh = after.some((k) => k.high > aHi);
      const tookLow = after.some((k) => k.low < aLo);
      const londonOpen = now.minute >= hm(2) && now.minute < hm(12);
      if (londonOpen && tookHigh !== tookLow) {
        const back = price < aHi && price > aLo;
        if (back) {
          // Judas swing: the false move out of the Asian range, then reversal.
          const dir: Direction = tookHigh ? "short" : "long";
          const extreme = tookHigh ? Math.max(...after.map((k) => k.high)) : Math.min(...after.map((k) => k.low));
          const stop = dir === "short" ? extreme + buffer : extreme - buffer;
          setups.push(
            make({
              strategy: "Judas swing",
              family: "ICT",
              direction: dir,
              status: "active",
              time: last.time,
              entry: price,
              stop,
              target: dir === "short" ? aLo : aHi,
              reason: `Price ran the Asian ${tookHigh ? "high" : "low"} after midnight and came back inside the range: a likely false move before the real one.`,
              confirmations: [`Asian range ${fmt(aLo)}–${fmt(aHi)}`, ...(kz ? [`In the ${kz.name}`] : [])],
            }),
          );
        } else if ((tookHigh && price > aHi) || (tookLow && price < aLo)) {
          const dir: Direction = tookHigh ? "long" : "short";
          const stop = (aHi + aLo) / 2;
          // Only with the daily trend: over 2009–2026 the breakouts against it lost money in both halves.
          const withTrend = dailyTrend === (dir === "long" ? "up" : "down");
          setups.push(
            make({
              strategy: "London breakout",
              family: "Breakout",
              direction: dir,
              status: withTrend ? "active" : "watch",
              time: last.time,
              entry: withTrend ? price : null,
              stop,
              target: rrTarget(dir, price, stop),
              reason: `Holding ${dir === "long" ? "above" : "below"} the Asian range (${fmt(aLo)}–${fmt(aHi)}) during London.`,
              confirmations: [
                `Asian range broken ${dir === "long" ? "up" : "down"}`,
                withTrend
                  ? `With the daily trend (last close ${dir === "long" ? "above" : "below"} the 50-day EMA)`
                  : dailyTrend
                    ? "Against the daily trend: not traded"
                    : "Daily trend unknown: not traded",
              ],
            }),
          );
        }
      }
    }

    // New York opening range: 9:30–9:45.
    const orStart = nyTime(now.day, hm(9, 30));
    const orEnd = nyTime(now.day, hm(9, 45));
    const or = c.filter((k) => k.time >= orStart && k.time < orEnd);
    {
      if (or.length && last.time >= orEnd && now.minute < hm(12)) {
        const hi = Math.max(...or.map((k) => k.high));
        const lo = Math.min(...or.map((k) => k.low));
        levels.push(
          { price: hi, label: "NY opening range high", tone: "muted" },
          { price: lo, label: "NY opening range low", tone: "muted" },
        );
        if (price > hi || price < lo) {
          const dir: Direction = price > hi ? "long" : "short";
          const stop = (hi + lo) / 2;
          setups.push(
            make({
              strategy: "Opening range breakout",
              family: "Breakout",
              direction: dir,
              status: "active",
              time: last.time,
              entry: price,
              stop,
              target: rrTarget(dir, price, stop),
              reason: `Price is ${dir === "long" ? "above" : "below"} the 9:30–9:45 New York range (${fmt(lo)}–${fmt(hi)}).`,
              confirmations: [`Closed ${dir === "long" ? "above" : "below"} the range`],
            }),
          );
        }
      }
    }
  }

  // ---------- Trend following: VWAP + EMA ----------
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const dayStartIdx = Math.max(
    0,
    c.findIndex((k) => nyClock(k.time).day === now.day),
  );
  let pv = 0;
  let n = 0;
  for (let i = dayStartIdx; i < c.length; i++) {
    pv += (c[i].high + c[i].low + c[i].close) / 3;
    n++;
  }
  const vwap = intraday && n ? pv / n : null;
  if (vwap !== null) levels.push({ price: vwap, label: "VWAP (session)", tone: "amber" });
  const ema20 = e20[e20.length - 1];
  const ema50 = e50[e50.length - 1];
  if (Number.isFinite(ema20) && Number.isFinite(ema50)) {
    const dir: Direction | null =
      ema20 > ema50 && (vwap === null || price > vwap)
        ? "long"
        : ema20 < ema50 && (vwap === null || price < vwap)
          ? "short"
          : null;
    if (dir) {
      const touched = c.slice(-3).some((k) => (dir === "long" ? k.low <= ema20 : k.high >= ema20));
      const swing = sw.filter((s) => s.kind === (dir === "long" ? "low" : "high")).at(-1);
      const stop = swing ? (dir === "long" ? swing.price - buffer : swing.price + buffer) : ema50;
      if (rr(dir, price, stop, rrTarget(dir, price, stop)) !== null)
        setups.push(
          make({
            strategy: "VWAP + EMA trend",
            family: "Trend",
            direction: dir,
            status: touched ? "active" : "watch",
            time: last.time,
            entry: price,
            stop,
            target: rrTarget(dir, price, stop),
            reason: `EMA 20 ${dir === "long" ? "above" : "below"} EMA 50${vwap !== null ? ` and price ${dir === "long" ? "above" : "below"} session VWAP` : ""}; ${touched ? "pulled back to the EMA 20" : "wait for a pullback to the EMA 20"}.`,
            confirmations: [
              `EMA 20 ${fmt(ema20)} / EMA 50 ${fmt(ema50)}`,
              ...(vwap !== null ? [`VWAP ${fmt(vwap)}`] : []),
            ],
          }),
        );
    }
  }

  // ---------- Momentum: Bollinger squeeze breakout ----------
  const bb = bollinger(closes, 20, 2);
  const w = bb.width;
  const i = c.length - 1;
  const squeezeLevel = quantile(w.slice(-120), 0.2);
  const wasSqueezed = w.slice(-6, -1).some((x) => x <= squeezeLevel);
  if (wasSqueezed && Number.isFinite(bb.upper[i])) {
    const dir: Direction | null = price > bb.upper[i] ? "long" : price < bb.lower[i] ? "short" : null;
    if (dir) {
      const stop = bb.mid[i];
      setups.push(
        make({
          strategy: "Bollinger squeeze breakout",
          family: "Momentum",
          direction: dir,
          status: "active",
          time: last.time,
          entry: price,
          stop,
          target: rrTarget(dir, price, stop),
          reason: `Bands were at their tightest 20% of the last 120 bars, and price just closed ${dir === "long" ? "above the upper" : "below the lower"} band.`,
          confirmations: ["Volatility expansion after a squeeze"],
        }),
      );
    } else if (w[i] <= squeezeLevel)
      setups.push(
        make({
          strategy: "Bollinger squeeze",
          family: "Momentum",
          direction: st.trend === "down" ? "short" : "long",
          status: "watch",
          time: last.time,
          entry: null,
          stop: null,
          target: null,
          reason: `Bands are in a squeeze (${fmt(bb.lower[i])}–${fmt(bb.upper[i])}); a close outside them is the trigger.`,
          confirmations: ["Low volatility: a breakout usually follows"],
        }),
      );
  }

  // ---------- Reversal: RSI divergence ----------
  const r = rsi(closes, 14);
  const highs = sw.filter((s) => s.kind === "high" && recent(s.i, 60)).slice(-2);
  const lows = sw.filter((s) => s.kind === "low" && recent(s.i, 60)).slice(-2);
  if (highs.length === 2 && highs[1].price > highs[0].price && r[highs[1].i] < r[highs[0].i] - 2)
    setups.push(
      make({
        strategy: "RSI bearish divergence",
        family: "Reversal",
        direction: "short",
        status: "watch",
        time: highs[1].time,
        entry: null,
        stop: highs[1].price + buffer,
        target: null,
        reason: `Higher high at ${fmt(highs[1].price)} with a lower RSI (${r[highs[1].i].toFixed(0)} vs ${r[highs[0].i].toFixed(0)}): momentum is fading.`,
        confirmations: ["Wait for a break of structure down before acting"],
      }),
    );
  if (lows.length === 2 && lows[1].price < lows[0].price && r[lows[1].i] > r[lows[0].i] + 2)
    setups.push(
      make({
        strategy: "RSI bullish divergence",
        family: "Reversal",
        direction: "long",
        status: "watch",
        time: lows[1].time,
        entry: null,
        stop: lows[1].price - buffer,
        target: null,
        reason: `Lower low at ${fmt(lows[1].price)} with a higher RSI (${r[lows[1].i].toFixed(0)} vs ${r[lows[0].i].toFixed(0)}): selling is fading.`,
        confirmations: ["Wait for a break of structure up before acting"],
      }),
    );

  // The user's own gold playbook: each reads a higher timeframe for the setup and a lower one for the entry.
  const FAMILY = { mss: "SMC", pdhl: "Reversal", snd: "SMC" } as const;
  for (const g of goldSetups(c, tf, prevDay)) {
    setups.push(
      make({
        strategy: GOLD_SETUPS[g.key].name,
        family: FAMILY[g.key],
        direction: g.direction,
        status: g.status,
        time: g.time,
        entry: g.entry,
        stop: g.stop,
        target: g.target,
        reason: g.reason,
        confirmations: g.confirmations,
      }),
    );
    for (const l of g.levels) if (!levels.some((x) => x.label === l.label && x.price === l.price)) levels.push(l);
  }

  // Active first, then by how recently they formed.
  setups.sort((x, y) => (x.status === y.status ? y.time - x.time : x.status === "active" ? -1 : 1));
  const seen = new Set<string>();
  return {
    setups: setups.filter((s) => !seen.has(s.id) && seen.add(s.id)),
    levels,
    context: {
      trend: st.trend,
      htfTrend: htfSt.trend,
      dailyBias: midnightOpen === null ? null : price > midnightOpen ? "premium" : "discount",
      midnightOpen,
      killZone: kz?.name ?? null,
      nextKillZone: nextKz,
      silverBullet: sb ? { name: sb.name, end: nyTime(now.day, sb.to) * 1000 } : null,
      crtTimeframe: crtTf.label,
    } satisfies Context,
  };
}

/** Compact number for setup text; the panel formats prices with the instrument's decimals. */
function fmt(n: number) {
  const abs = Math.abs(n);
  return n.toFixed(abs >= 1000 ? 2 : abs >= 10 ? 2 : 4);
}

function fmtNy(minute: number) {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}
