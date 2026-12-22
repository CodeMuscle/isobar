import { describe, expect, it } from "vitest";
import type { ClosedTrade } from "@/lib/desk";
import {
  allRedDays,
  applyWhatIf,
  classifyDays,
  correlation,
  dayReports,
  edges,
  istMinutes,
  istWeekdayIndex,
  NO_RULES,
  stopEnteringAt,
  summary,
  teams,
} from "@/lib/insights";
import type { Candle } from "@/lib/types";

// Mon 21 Dec 2026, 00:00 IST.
const MON = Date.UTC(2026, 11, 20, 18, 30);
const H = 36e5;
let n = 0;
const trade = (openH: number, pnl: number, strategy = "A", holdH = 0.5): ClosedTrade => ({
  id: `t${n++}`,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 2000,
  stop: 1990,
  target: 2030,
  exit: 2000 + pnl / 50,
  pnl,
  openedAt: MON + openH * H,
  closedAt: MON + (openH + holdH) * H,
  strategy,
  origin: "strategy",
});

describe("IST helpers", () => {
  it("reads weekday and minutes on the IST clock", () => {
    expect(istWeekdayIndex(MON)).toBe(0);
    expect(istMinutes(MON + 13.5 * H)).toBe(13 * 60 + 30);
    expect(istWeekdayIndex(MON + 24 * H + 1)).toBe(1);
  });
});

describe("dayReports", () => {
  it("groups by close day, newest first, with per-strategy totals and the day's path", () => {
    const ts = [trade(10, 100), trade(12, -40, "B"), trade(14, 60), trade(34, -20)];
    const [tue, mon] = dayReports(ts);
    expect(mon.day).toBe(MON);
    expect(mon.trades).toBe(3);
    expect(mon.pnl).toBe(120);
    expect(mon.byStrategy[0]).toMatchObject({ strategy: "A", pnl: 160, trades: 2 });
    expect(mon.path.map((p) => p.pnl)).toEqual([100, 60, 120]);
    expect(mon.peak).toBe(120);
    expect(mon.best?.pnl).toBe(100);
    expect(mon.worst?.pnl).toBe(-40);
    expect(tue.pnl).toBe(-20);
  });
});

describe("applyWhatIf", () => {
  const ts = [trade(9, -50), trade(10, -50), trade(11, 200), trade(20, 80), trade(23, -30)];
  it("changes nothing with no rules", () => {
    expect(applyWhatIf(ts, NO_RULES).kept).toHaveLength(5);
  });
  it("skips entries from a set time on", () => {
    const r = applyWhatIf(ts, { ...NO_RULES, noEntriesFrom: "22:30" });
    expect(r.kept).toHaveLength(4);
    expect(r.skipped[0].reason).toBe("From 22:30 on");
  });
  it("stops after losses in a row, using only trades closed by the next entry", () => {
    const r = applyWhatIf(ts, { ...NO_RULES, lossStreakStop: 2 });
    expect(r.kept.map((t) => t.pnl)).toEqual([-50, -50]);
    expect(r.skipped.every((s) => s.reason === "2 losses in a row")).toBe(true);
  });
  it("applies a day loss stop and a daily cap", () => {
    expect(applyWhatIf(ts, { ...NO_RULES, dayLossStop: 100 }).kept).toHaveLength(2);
    expect(applyWhatIf(ts, { ...NO_RULES, maxTradesPerDay: 3 }).kept).toHaveLength(3);
  });
  it("waits after a loss", () => {
    const r = applyWhatIf([trade(9, -50), trade(9.75, 40), trade(11, 40)], { ...NO_RULES, coolDownMin: 30 });
    expect(r.kept.map((t) => t.pnl)).toEqual([-50, 40]);
  });
  it("leaves out strategies and weekdays", () => {
    const r = applyWhatIf([trade(9, 10, "A"), trade(10, 10, "B"), trade(33, 10, "A")], {
      ...NO_RULES,
      skipStrategies: ["B"],
      skipWeekdays: [1],
    });
    expect(r.kept).toHaveLength(1);
  });
});

describe("summary and time of day", () => {
  it("measures the deepest dip across days", () => {
    const s = summary([trade(10, 100), trade(34, -150), trade(58, 30)]);
    expect(s.pnl).toBe(-20);
    expect(s.deepestDip).toBe(150);
    expect(s.worstDay).toBe(-150);
    expect(s.greenDays).toBe(2);
  });
  it("adds up what was entered before each hour", () => {
    const s = stopEnteringAt([trade(9, 50), trade(22, -80)]);
    expect(s[10].pnl).toBe(50);
    expect(s[24].pnl).toBe(-30);
  });
});

describe("classifyDays", () => {
  const flat = (i: number, o: number, h: number, l: number, c: number): Candle => ({
    time: Math.floor((MON - 30 * 864e5 + i * 864e5) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
  });
  const base = Array.from({ length: 21 }, (_, i) => flat(i, 2000, 2010, 1990, 2000));
  it("labels trend, wild and sideways days, and gaps", () => {
    const up = classifyDays([...base, flat(21, 2001, 2022, 1999, 2020)]).pop()!;
    expect(up.kind).toBe("trend-up");
    expect(up.gap).toBe("flat");
    const wild = classifyDays([...base, flat(21, 2000, 2030, 1970, 2005)]).pop()!;
    expect(wild.kind).toBe("wild");
    const quiet = classifyDays([...base, flat(21, 2006, 2008, 1998, 2004)]).pop()!;
    expect(quiet.kind).toBe("sideways");
    expect(quiet.gap).toBe("gap-up");
  });
});

describe("overlap and edge", () => {
  it("computes correlation, combinations and all-red days", () => {
    expect(correlation([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(correlation([1, 1, 1], [1, 2, 3])).toBeNull();
    const ts = [trade(10, -10, "A"), trade(10, -20, "B"), trade(34, 30, "A"), trade(34, -5, "B")];
    expect(allRedDays(ts)).toEqual({ multi: 2, red: 1 });
    const t = teams(ts);
    expect(t).toHaveLength(3);
    expect(t.find((x) => x.members.join() === "A")?.net).toBe(20);
  });
  it("shows how much rests on the best trade", () => {
    const [e] = edges([trade(10, 500), trade(11, -50), trade(12, -60)]);
    expect(e.pnl).toBe(390);
    expect(e.withoutBest).toBe(-110);
    expect(e.profitFactor).toBeCloseTo(500 / 110);
  });
});
