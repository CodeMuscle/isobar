import { describe, expect, it } from "vitest";
import { trackAll, trackZone, zoneStats, zoneStatus, type Zone, type ZoneLog } from "@/lib/zones";
import type { Candle } from "@/lib/types";

const H = 3600;
const T0 = Date.UTC(2026, 11, 21, 0, 0) / 1000;
const bar = (i: number, o: number, h: number, l: number, c: number): Candle => ({
  time: T0 + i * H,
  open: o,
  high: h,
  low: l,
  close: c,
});
const zone = (p: Partial<Zone> = {}): Zone => ({
  id: "z",
  markedAt: T0 * 1000,
  side: "buy",
  low: 3580,
  high: 3590,
  size: 200,
  note: "",
  leftAt: null,
  returnedAt: null,
  checkedTo: 0,
  ...p,
});
const NOW = (T0 + 48 * H) * 1000;

describe("zone tracking", () => {
  it("counts a return only after price has closed beyond the zone", () => {
    const bars = [
      bar(0, 3585, 3592, 3582, 3588), // still inside: not left
      bar(1, 3588, 3600, 3587, 3598), // closes above: left
      bar(2, 3598, 3610, 3595, 3605),
      bar(3, 3605, 3606, 3589, 3593), // trades back to 3589: returned
    ];
    const z = trackZone(zone(), bars, H, NOW, 10);
    expect(z.leftAt).toBe((T0 + 2 * H) * 1000);
    expect(z.returnedAt).toBe((T0 + 3 * H) * 1000);
    expect(zoneStatus(z, 10, NOW)).toBe("returned");
  });

  it("mirrors for a sell zone and remembers what it has checked", () => {
    const z0 = zone({ side: "sell", low: 3700, high: 3710 });
    const a = trackZone(z0, [bar(0, 3705, 3706, 3690, 3692), bar(1, 3692, 3695, 3680, 3685)], H, NOW, 10);
    expect(a.leftAt).toBe((T0 + H) * 1000);
    expect(a.returnedAt).toBeNull();
    expect(a.checkedTo).toBe((T0 + 2 * H) * 1000);
    const b = trackZone(a, [bar(1, 0, 9999, 0, 0), bar(2, 3685, 3701, 3684, 3699)], H, NOW, 10);
    expect(b.returnedAt).toBe((T0 + 2 * H) * 1000);
  });

  it("expires a zone that hasn't come back in time and leaves it out of the rate until then", () => {
    const left = trackZone(zone(), [bar(0, 3591, 3600, 3591, 3598)], H, NOW, 10);
    expect(zoneStatus(left, 10, NOW)).toBe("left");
    expect(zoneStatus(left, 1, NOW)).toBe("expired");
    const log: ZoneLog = {
      expiryDays: 1,
      zones: [
        left,
        trackZone(
          zone({ id: "b", size: 520 }),
          [bar(0, 3591, 3600, 3591, 3598), bar(5, 3598, 3599, 3586, 3590)],
          H,
          NOW,
          1,
        ),
      ],
    };
    const [all, ...rest] = zoneStats(log, NOW);
    expect(all).toMatchObject({ total: 2, returned: 1, expired: 1, rate: 0.5, medianHours: 4 });
    expect(rest.map((s) => s.bucket)).toEqual(["200–499", "500+"]);
  });

  it("falls back to daily bars for the time before the hourly bars begin", () => {
    const D = 86400;
    const d1: Candle[] = [
      { time: T0 - 3 * D, open: 3585, high: 3600, low: 3584, close: 3598 },
      { time: T0 - 2 * D, open: 3598, high: 3610, low: 3588, close: 3605 },
    ];
    const log: ZoneLog = { expiryDays: 10, zones: [zone({ markedAt: (T0 - 3 * D) * 1000 })] };
    const out = trackAll(log, [bar(0, 3605, 3606, 3600, 3602)], d1, NOW);
    expect(out.zones[0].returnedAt).toBe((T0 - 2 * D) * 1000);
  });
});
