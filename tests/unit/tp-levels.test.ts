import { describe, expect, it } from "vitest";
import { levelsText, tpLevels, tpReachedText, tpsReached } from "@/lib/tp-levels";

describe("TP levels", () => {
  it("uses 1R and 2R, with the strategy's target as TP3 when it is beyond 2R", () => {
    expect(tpLevels(1, 3600, 3590, 3640)).toEqual([3610, 3620, 3640]);
    expect(tpLevels(-1, 3600, 3610, 3550)).toEqual([3590, 3580, 3550]);
  });

  it("splits a target at 2R or nearer into thirds", () => {
    expect(tpLevels(1, 3600, 3590, 3615)).toEqual([3605, 3610, 3615]);
  });

  it("uses 3R for TP3 with no target, and gives no levels with no stop", () => {
    expect(tpLevels(1, 3600, 3590, null)).toEqual([3610, 3620, 3630]);
    expect(tpLevels(1, 3600, null, 3650)).toBeNull();
  });

  it("counts the levels a price has reached on either side", () => {
    expect(tpsReached(1, [3610, 3620, 3640], 3625)).toBe(2);
    expect(tpsReached(-1, [3590, 3580, 3550], 3591)).toBe(0);
    expect(tpsReached(-1, [3590, 3580, 3550], 3540)).toBe(3);
  });

  it("writes the entry and TP alert text", () => {
    const p = {
      side: 1 as const,
      entry: 3600,
      stop: 3590,
      target: 3640,
      symbol: "XAUUSD" as const,
      strategy: "Turtle",
    };
    expect(levelsText(p)).toBe("SL 3,590.00 · TP1 3,610.00 · TP2 3,620.00 · TP3 3,640.00");
    expect(tpReachedText(p, 1, 3611)).toContain("TP1 3,610.00 reached on BUY XAUUSD (Turtle)");
    expect(tpReachedText(p, 1, 3611)).toContain("Next: TP2 3,620.00");
  });
});
