import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { BtTrade } from "@/lib/backtest";
import {
  historyShortfall,
  applyVerdicts,
  decodeBars,
  encodeBars,
  foldHistData,
  HistoryReader,
  mergeBars,
  reviewOf,
  verdictOf,
  type ReviewStrategy,
} from "@/lib/review";
import { reviewJobs } from "@/lib/review-run";
import type { Candle } from "@/lib/types";
import { zipEntries } from "@/lib/zip";
import { MemoryKv } from "@/server/kv";
import { keepLiveBars, readIndex, readMonth, saveBars } from "@/server/review";

const bar = (time: number, p = 2000): Candle => ({ time, open: p, high: p + 1, low: p - 1, close: p + 0.5 });

describe("bar storage", () => {
  it("round-trips bars and rejects bad lines", () => {
    const bars = [bar(1_700_000_100), bar(1_700_000_400, 2001.25)];
    expect(decodeBars(encodeBars(bars))).toEqual(bars);
    expect(decodeBars("1700000100,1,2,3")).toBeNull();
    expect(decodeBars("1700000100,10,9,8,10")).toBeNull(); // high below the open
    expect(decodeBars("1700000101,10,11,9,10")).toBeNull(); // not on a 5M boundary
  });

  it("merges with the newer bar winning", () => {
    const merged = mergeBars([bar(300), bar(600)], [bar(600, 3000), bar(900)]);
    expect(merged.map((b) => b.time)).toEqual([300, 600, 900]);
    expect(merged[1].open).toBe(3000);
  });

  it("folds HistData minutes (both formats, New York standard time) into 5M bars in UTC", () => {
    const into = new Map<number, Candle>();
    const mt = "2017.01.02,18:01,1150.67,1151,1150.5,1150.9,0\n2017.01.02,18:03,1151,1152.1,1150.8,1152,0\n";
    const ascii = "20170102 180500;1152;1153;1151.5;1152.5;0\nbad line\n";
    expect(foldHistData(mt, into)).toEqual({ used: 2, skipped: 0 });
    expect(foldHistData(ascii, into)).toEqual({ used: 1, skipped: 1 });
    const t0 = Date.UTC(2017, 0, 2, 23, 0) / 1000; // 18:00 EST is 23:00 UTC
    expect(into.get(t0)).toEqual({ time: t0, open: 1150.67, high: 1152.1, low: 1150.5, close: 1152 });
    expect(into.get(t0 + 300)?.close).toBe(1152.5);
  });

  const read = (text: string) => {
    const into = new Map<number, Candle>();
    const r = new HistoryReader(into);
    for (const line of text.split("\n")) r.push(line);
    return { into, r, problem: r.problem("file.csv") };
  };

  it("reads dukascopy-node's CSV (UTC, times in milliseconds) into 5M bars", () => {
    const t0 = Date.UTC(2009, 2, 2, 8, 0);
    const csv = [
      "timestamp,open,high,low,close,volume",
      `${t0},940.1,941,939.8,940.5,0.12`,
      `${t0 + 60_000},940.5,942,940.2,941.7,0.2`,
      `${t0 + 300_000},941.7,941.9,941,941.2,0.1`,
    ].join("\n");
    const { into, problem } = read(csv);
    expect(problem).toBeNull();
    expect(into.get(t0 / 1000)).toEqual({ time: t0 / 1000, open: 940.1, high: 942, low: 939.8, close: 941.7 });
    expect(into.get(t0 / 1000 + 300)?.close).toBe(941.2);
  });

  it("reads Dukascopy's web export and leaves out its flat closed-market bars", () => {
    const csv = [
      "Gmt time,Open,High,Low,Close,Volume",
      "02.03.2009 08:00:00.000,940.1,941,939.8,940.5,0.12",
      "02.03.2009 08:05:00.000,940.5,940.5,940.5,940.5,0",
    ].join("\n");
    const { into, problem } = read(csv);
    expect(problem).toBeNull();
    expect([...into.keys()]).toEqual([Date.UTC(2009, 2, 2, 8) / 1000]);
  });

  it("still reads HistData lines, and refuses a CSV with no time zone or with hourly bars", () => {
    expect(read("2017.01.02,18:01,1150.67,1151,1150.5,1150.9,0").problem).toBeNull();
    expect(
      read("date,open,high,low,close\n2020-01-02 08:00,1,2,0.5,1.5\n2020-01-02 08:01,1,2,0.5,1.5").problem,
    ).toMatch(/carry no time zone/);
    const t = Date.UTC(2020, 0, 2) / 1000;
    const hourly = ["timestamp,open,high,low,close", ...[0, 1, 2].map((i) => `${t + i * 3600},1,2,0.5,1.5`)];
    expect(read(hourly.join("\n")).problem).toMatch(/60-minute bars/);
    expect(read("hello\nworld").problem).toMatch(/no price bars/);
  });
});

describe("verdicts", () => {
  const base = {
    trades: 200,
    profitFactor: 1.6,
    avgR: 0.2,
    profitableYears: 14,
    years: 18,
    recentR: 12,
    recentTrades: 40,
    maxDrawdownPct: 4,
  };

  it("keeps a strategy that clears every rule", () => {
    expect(verdictOf(base)).toEqual({ verdict: "keep", reasons: ["Clears every rule"] });
  });

  it("watches one with a recent edge but a weak long record, and switches off the rest", () => {
    const watch = verdictOf({
      ...base,
      profitFactor: 0.95,
      avgR: -0.03,
      profitableYears: 6,
      recentR: 30,
      recentTrades: 400,
    });
    expect(watch.verdict).toBe("watch");
    expect(watch.reasons.join(" ")).toMatch(/Profitable in 6 of 18 years/);
    expect(verdictOf({ ...base, avgR: -0.12, profitFactor: 0.8, recentR: -20 }).verdict).toBe("off");
    expect(verdictOf({ ...base, trades: 20 }).verdict).toBe("off");
    expect(verdictOf({ ...base, error: "boom" }).reasons[0]).toMatch(/boom/);
  });

  it("measures trades in R, by year and over the last three years", () => {
    const now = Date.UTC(2026, 11, 29);
    const t = (y: number, pnl: number): BtTrade =>
      ({
        entryTime: Date.UTC(y, 5, 1) / 1000,
        exitTime: Date.UTC(y, 5, 2) / 1000,
        pnl,
        entry: 2000,
        stop: 1990,
        lots: 1,
      }) as BtTrade;
    // Risk is 10 × 1 lot × 100 oz = $1,000 a trade.
    const s = reviewOf(
      { name: "X", group: "Desk plan", traded: true },
      [t(2020, 2000), t(2020, -1000), t(2025, 3000)],
      now,
    );
    expect(s.totalR).toBe(4);
    expect(s.byYear).toEqual([
      { year: 2020, r: 1, trades: 2 },
      { year: 2025, r: 3, trades: 1 },
    ]);
    expect(s.recentR).toBe(3);
    expect(s.profitFactor).toBe(5);
    expect(s.verdict).toBe("off"); // only three trades
  });

  it("applies a report: kept strategies on, covered others off, the rest untouched", () => {
    const s = (name: string, verdict: ReviewStrategy["verdict"], traded = true) =>
      ({ name, verdict, traded }) as ReviewStrategy;
    const off = applyVerdicts(["A", "Untested"], {
      strategies: [s("A", "keep"), s("B", "watch"), s("C", "off"), s("D", "off", false)],
    });
    expect(off.sort()).toEqual(["B", "C", "Untested"]);
  });

  it("covers every strategy the bot trades, once", () => {
    const names = reviewJobs().map((j) => j.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBe(21);
    // Alert-only scanners never trade: nothing to test.
    for (const n of ["Bollinger squeeze", "RSI bullish divergence", "RSI bearish divergence"])
      expect(names).not.toContain(n);
    expect(names).toContain("Inverse FVG (IFVG)");
  });
});

describe("zip", () => {
  it("reads deflated and stored entries", async () => {
    const enc = new TextEncoder();
    const files = [
      { name: "a.csv", data: enc.encode("2017.01.02,18:01,1,2,0.5,1.5,0\n".repeat(50)), method: 8 },
      { name: "b.txt", data: enc.encode("hello"), method: 0 },
    ];
    const parts: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const f of files) {
      const body = f.method === 8 ? deflateRawSync(f.data) : Buffer.from(f.data);
      const name = Buffer.from(f.name);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(f.method, 8);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(f.data.length, 22);
      local.writeUInt16LE(name.length, 26);
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(f.method, 10);
      cd.writeUInt32LE(body.length, 20);
      cd.writeUInt32LE(f.data.length, 24);
      cd.writeUInt16LE(name.length, 28);
      cd.writeUInt32LE(offset, 42);
      parts.push(local, name, body);
      central.push(cd, name);
      offset += 30 + name.length + body.length;
    }
    const cdBuf = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(cdBuf.length, 12);
    end.writeUInt32LE(offset, 16);
    const zip = Buffer.concat([...parts, cdBuf, end]);
    const entries = zipEntries(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.length));
    expect(entries.map((e) => e.name)).toEqual(["a.csv", "b.txt"]);
    expect(new TextDecoder().decode(await entries[0].bytes())).toBe("2017.01.02,18:01,1,2,0.5,1.5,0\n".repeat(50));
    expect(new TextDecoder().decode(await entries[1].bytes())).toBe("hello");
    expect(() => zipEntries(new ArrayBuffer(10))).toThrow(/Not a ZIP/);
  });
});

describe("server history", () => {
  it("stores bars by month and tops them up from the runner about once an hour", async () => {
    const store = new MemoryKv();
    const jan = Date.UTC(2026, 0, 31, 23, 50) / 1000;
    await saveBars(store, [bar(jan), bar(jan + 300), bar(jan + 600)]);
    expect(await readIndex(store)).toEqual({ "2026-01": 2, "2026-02": 1 });

    const now = (jan + 1200) * 1000;
    // The bar still forming (started 0 s ago) is left out.
    expect(await keepLiveBars(store, [bar(jan + 900), bar(jan + 1200)], now)).toBe(1);
    expect((await readMonth(store, "2026-02")).map((b) => b.time)).toEqual([jan + 600, jan + 900]);
    // Again within the hour: nothing.
    expect(await keepLiveBars(store, [bar(jan + 1200)], now + 10 * 60_000)).toBe(0);
    expect(await keepLiveBars(store, [bar(jan + 1200)], now + 60 * 60_000)).toBe(1);
  });
});

describe("history check", () => {
  const span = (from: number, to: number) => historyShortfall({ dataFrom: from, dataTo: to });
  it("trusts three years or more, and says how little a shorter review covered", () => {
    expect(span(Date.UTC(2009, 2, 15), Date.UTC(2026, 11, 25))).toBeNull();
    expect(span(Date.UTC(2023, 11, 1), Date.UTC(2026, 11, 2))).toBeNull();
    expect(span(Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 29))).toMatch(/^This review tested only 1 month of history/);
    expect(span(Date.UTC(2026, 5, 1), Date.UTC(2026, 11, 1))).toContain("only 6 months");
    expect(span(Date.UTC(2024, 11, 1), Date.UTC(2026, 11, 1))).toContain("only 2 years");
  });
});
