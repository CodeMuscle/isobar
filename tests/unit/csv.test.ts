import { describe, expect, it } from "vitest";
import { exportTrades, importTrades, parseCsv, TIMEZONES } from "@/lib/csv";

let n = 0;
const id = () => `t${++n}`;

describe("parseCsv", () => {
  it("handles quotes, escaped quotes and semicolons", () => {
    expect(parseCsv('a,"b,c","say ""hi"""\n1,2,3')).toEqual([
      ["a", "b,c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("a;b\r\n1;2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("importTrades", () => {
  it("reads an MT5 history export with two Time and Price columns", () => {
    const csv = [
      "Time,Position,Symbol,Type,Volume,Price,S / L,T / P,Time,Price,Commission,Swap,Profit",
      "2026.12.14 10:00:00,501,XAUUSD,buy,0.50,4158.20,4149.00,4192.00,2026.12.14 12:00:00,4170.20,0,0,600.00",
      "2026.12.14 11:00:00,502,EURUSD,sell,1.00,1.05,,,2026.12.14 12:00:00,1.04,0,0,100.00",
      "2026.12.14 13:00:00,503,XAUUSD,sell,0.20,4170.00,,,2026.12.14 14:00:00,4175.00,0,0,-100.00",
    ].join("\n");
    const r = importTrades(csv, TIMEZONES.utc, id);
    expect(r.trades).toHaveLength(2);
    expect(r.otherSymbols).toBe(1);
    const [a, b] = r.trades;
    expect(a).toMatchObject({
      side: 1,
      lots: 0.5,
      entry: 4158.2,
      exit: 4170.2,
      stop: 4149,
      target: 4192,
      pnl: 600,
      reason: "import",
    });
    expect(a.openedAt).toBe(Date.UTC(2026, 11, 14, 10));
    expect(a.closedAt).toBe(Date.UTC(2026, 11, 14, 12));
    expect(b).toMatchObject({ side: -1, stop: null, target: null, pnl: -100 });
  });

  it("applies the file's time zone and skips bad rows", () => {
    const csv =
      "Open time,Symbol,Type,Lots,Entry,Exit,Close time\n14/12/2026 15:30,GOLD,Buy,0.1,4100,4110,14/12/2026 16:30\n14/12/2026 15:30,XAUUSD,deposit,1,1,1,14/12/2026 16:30";
    const r = importTrades(csv, TIMEZONES.ist, id);
    expect(r.trades[0].openedAt).toBe(Date.UTC(2026, 11, 14, 10));
    // No profit column: worked out from prices at 100 oz a lot.
    expect(r.trades[0].pnl).toBeCloseTo(100, 6);
    expect(r.skipped).toHaveLength(1);
  });

  it("says so when there is no header", () => {
    expect(importTrades("1,2,3", 0, id).skipped[0].why).toMatch(/header/);
  });
});

describe("exportTrades", () => {
  it("round-trips through the importer", () => {
    const r = importTrades(
      'Open time,Symbol,Type,Lots,Entry,Exit,Close time,Profit,Notes\n2026-12-14 10:00,XAUUSD,sell,0.3,4170,4160,2026-12-14 11:00,300,"good, clean"',
      TIMEZONES.utc,
      id,
    );
    const csv = exportTrades(r.trades);
    expect(csv.split("\n")[0]).toContain("Opened (IST)");
    expect(csv).toContain('"good, clean"');
    const back = importTrades(
      csv.replace("Opened (IST)", "Open time").replace("Closed (IST)", "Close time"),
      TIMEZONES.ist,
      id,
    );
    expect(back.trades[0]).toMatchObject({ side: -1, lots: 0.3, entry: 4170, exit: 4160, pnl: 300 });
  });
});
