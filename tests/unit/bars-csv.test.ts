import { describe, expect, it } from "vitest";
import { parseBars, parseBarTime } from "@/lib/bars-csv";

const utc = (s: string) => Date.parse(s) / 1000;

describe("bar CSV import", () => {
  it("reads MT5 Export bars in broker time", () => {
    const text = [
      "<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>",
      "2026.12.14\t10:00:00\t4300.10\t4305.00\t4299.00\t4304.20\t1200\t0\t12",
      "2026.12.14\t11:00:00\t4304.20\t4310.00\t4301.00\t4308.00\t900\t0\t12",
    ].join("\n");
    const r = parseBars(text, 120);
    expect(r.format).toBe("mt5");
    expect(r.bars).toHaveLength(2);
    expect(r.bars[0]).toEqual({
      time: utc("2026-12-14T08:00:00Z"),
      open: 4300.1,
      high: 4305,
      low: 4299,
      close: 4304.2,
    });
    expect(r.tfSeconds).toBe(3600);
  });

  it("reads MT5 daily bars, which have no time column", () => {
    const r = parseBars(
      "<DATE>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\n2026.12.14\t1\t2\t0.5\t1.5\n2026.12.15\t1.5\t2\t1\t1.8",
      0,
    );
    expect(r.bars.map((b) => b.time)).toEqual([utc("2026-12-14T00:00:00Z"), utc("2026-12-15T00:00:00Z")]);
    expect(r.tfSeconds).toBe(86400);
  });

  it("reads HistData ASCII and says it is EST", () => {
    const r = parseBars(
      "20240102 180000;2062.95;2063.4;2062.5;2063.1;0\n20240102 180100;2063.1;2063.2;2062.9;2063;0",
      -300,
    );
    expect(r.format).toBe("histdata");
    expect(r.impliedTz).toBe("est");
    expect(r.bars[0].time).toBe(utc("2024-01-02T23:00:00Z"));
    expect(r.tfSeconds).toBe(60);
  });

  it("reads Dukascopy's export and drops flat closed-market bars", () => {
    const text = [
      "Gmt time,Open,High,Low,Close,Volume",
      "02.01.2024 00:00:00.000,2062.9,2064.1,2061.8,2063.5,0.51",
      "06.01.2024 00:00:00.000,2049.1,2049.1,2049.1,2049.1,0",
    ].join("\r\n");
    const r = parseBars(text, 0);
    expect(r.format).toBe("dukascopy");
    expect(r.impliedTz).toBe("utc");
    expect(r.bars).toHaveLength(1);
    expect(r.bars[0].time).toBe(utc("2024-01-02T00:00:00Z"));
  });

  it("reads dukascopy-node and generic files with epoch or ISO times", () => {
    const a = parseBars("timestamp,open,high,low,close,volume\n1704153600000,1,2,0.5,1.5,3", 330);
    expect(a.bars[0].time).toBe(1704153600);
    expect(a.zoned).toBe(true);
    const b = parseBars("2024-01-02T00:00:00Z,1,2,0.5,1.5\n2024.01.02,01:00,1.5,2,1,1.2", 0);
    expect(b.bars.map((x) => x.time)).toEqual([1704153600]);
    expect(b.skipped).toBe(1);
  });

  it("skips bad rows and de-duplicates by time", () => {
    const r = parseBars(
      "date,open,high,low,close\n2024-01-02,1,2,0.5,1.5\n2024-01-02,1,2,0.5,1.6\nnot a date,1,2,3,4\n2024-01-03,1,0.5,2,1",
      0,
    );
    expect(r.bars).toHaveLength(1);
    expect(r.bars[0].close).toBe(1.6);
    expect(r.skipped).toBe(2);
  });

  it("rejects impossible dates", () => {
    expect(parseBarTime("2024.13.01 00:00", 0)).toBeNull();
    expect(parseBarTime("2024.01.01 25:00", 0)).toBeNull();
  });
});
