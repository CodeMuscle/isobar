import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Schedule } from "@/hooks/use-insights";

// The stores keep their value in localStorage; give the node test a small one.
const mem = new Map<string, string>();
vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} });
vi.stubGlobal("localStorage", {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});
let mod: typeof import("@/hooks/use-insights");
beforeAll(async () => {
  mod = await import("@/hooks/use-insights");
});

// Mon 21 Dec 2026, 00:00 IST.
const MON = Date.UTC(2026, 11, 20, 18, 30);
const H = 36e5;
const s = (p: Partial<Schedule>): Schedule => ({
  id: "x",
  name: "x",
  days: [0, 1, 2, 3, 4],
  from: "12:30",
  to: "17:30",
  strategies: ["A"],
  on: true,
  ...p,
});

describe("schedules", () => {
  it("runs inside its IST window on its days", () => {
    expect(mod.scheduleActive(s({}), MON + 13 * H)).toBe(true);
    expect(mod.scheduleActive(s({}), MON + 18 * H)).toBe(false);
    expect(mod.scheduleActive(s({}), MON + 5 * 24 * H + 13 * H)).toBe(false); // Saturday
    expect(mod.scheduleActive(s({ on: false }), MON + 13 * H)).toBe(false);
  });
  it("runs past midnight into the next day", () => {
    const night = s({ from: "22:00", to: "02:00", days: [0] });
    expect(mod.scheduleActive(night, MON + 23 * H)).toBe(true);
    expect(mod.scheduleActive(night, MON + 25 * H)).toBe(true);
    expect(mod.scheduleActive(night, MON + 3 * H)).toBe(false);
  });
  it("blocks nothing while switched off, then only strategies outside a running schedule", () => {
    mod.scheduleStore.set({ enabled: false, items: [s({})] });
    expect(mod.scheduleBlock("B", MON + 13 * H)).toBeNull();
    mod.scheduleStore.set({ enabled: true, items: [s({})] });
    expect(mod.scheduleBlock("A", MON + 13 * H)).toBeNull();
    expect(mod.scheduleBlock("B", MON + 13 * H)).toMatch(/Not in the schedule/);
    expect(mod.scheduleBlock("A", MON + 20 * H)).toMatch(/No schedule is running/);
  });
});
