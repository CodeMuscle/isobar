import { describe, expect, it } from "vitest";
import { groupsIn, levelGroup } from "@/lib/chart-overlays";

describe("chart overlay groups", () => {
  it("puts every level the strategies draw in a group", () => {
    const cases: [string, string][] = [
      ["NY midnight open", "session"],
      ["Asian high", "session"],
      ["NY opening range low", "session"],
      ["VWAP (session)", "session"],
      ["PDH", "session"],
      ["PDL", "session"],
      ["CRT high (4H)", "crt"],
      ["CRT 50%", "crt"],
      ["FVG ▲ top", "fvg"],
      ["FVG ▼ bottom", "fvg"],
      ["Equal highs (BSL)", "liquidity"],
      ["Equal lows (SSL)", "liquidity"],
      ["Swept 15M low", "liquidity"],
      ["5M MSS level", "liquidity"],
      ["OTE 70.5%", "fib"],
      ["Equilibrium", "fib"],
      ["4H demand top", "zones"],
      ["4H supply bottom", "zones"],
      ["Entry", "setup"],
      ["Stop", "setup"],
      ["Target", "setup"],
      ["Something new", "other"],
    ];
    for (const [label, group] of cases) expect([label, levelGroup(label)]).toEqual([label, group]);
  });

  it("lists the groups present, in display order, with counts", () => {
    expect(groupsIn(["Target", "PDH", "PDL"], ["trades"]).map((g) => [g.id, g.count])).toEqual([
      ["session", 2],
      ["setup", 1],
      ["trades", 0],
    ]);
  });
});
