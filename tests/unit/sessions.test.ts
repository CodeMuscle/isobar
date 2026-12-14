import { describe, expect, it } from "vitest";
import { fxWeek, overlapToday, sessionStates, SESSIONS, sessionWindows, tzOffsetMs, zonedTime } from "@/lib/sessions";
import { formatIstTime } from "@/lib/time";

const london = SESSIONS.find((s) => s.id === "london")!;
const ny = SESSIONS.find((s) => s.id === "newyork")!;

describe("time zones", () => {
  it("knows DST offsets", () => {
    expect(tzOffsetMs(Date.UTC(2026, 11, 14), "Europe/London")).toBe(0);
    expect(tzOffsetMs(Date.UTC(2026, 6, 14), "Europe/London")).toBe(3600_000);
    expect(tzOffsetMs(Date.UTC(2026, 11, 14), "America/New_York")).toBe(-5 * 3600_000);
  });
  it("converts local wall time to UTC", () => {
    expect(zonedTime(2026, 11, 14, 8, 0, "Europe/London")).toBe(Date.UTC(2026, 11, 14, 8));
    expect(zonedTime(2026, 6, 14, 8, 0, "Europe/London")).toBe(Date.UTC(2026, 6, 14, 7));
  });
});

describe("sessions in IST", () => {
  it("London opens 1:30 PM IST in winter and 12:30 PM in summer", () => {
    const winter = sessionWindows(london, Date.UTC(2026, 11, 14), Date.UTC(2026, 11, 15))[0];
    expect(formatIstTime(winter.start)).toBe("1:30 PM");
    const summer = sessionWindows(london, Date.UTC(2026, 6, 14), Date.UTC(2026, 6, 15))[0];
    expect(formatIstTime(summer.start)).toBe("12:30 PM");
  });
  it("New York runs 6:30 PM to 3:30 AM IST in winter", () => {
    const w = sessionWindows(ny, Date.UTC(2026, 11, 14, 12), Date.UTC(2026, 11, 15))[0];
    expect([formatIstTime(w.start), formatIstTime(w.end)]).toEqual(["6:30 PM", "3:30 AM"]);
  });
  it("skips weekends", () => {
    // Saturday 19 Dec 2026
    expect(sessionWindows(london, Date.UTC(2026, 11, 19), Date.UTC(2026, 11, 20))).toEqual([]);
  });
  it("reports state and the London–New York overlap", () => {
    const now = Date.UTC(2026, 11, 14, 14, 0); // Mon 7:30 PM IST
    const { sessions } = sessionStates(now);
    const byId = Object.fromEntries(sessions.map((s) => [s.def.id, s]));
    expect(byId.london.open).toBe(true);
    expect(byId.newyork.open).toBe(true);
    expect(byId.tokyo.open).toBe(false);
    const o = overlapToday(byId.london, byId.newyork)!;
    expect([formatIstTime(o.start), formatIstTime(o.end)]).toEqual(["6:30 PM", "10:30 PM"]);
  });
});

describe("fxWeek", () => {
  it("is closed on Saturday and opens Sunday 5 PM New York", () => {
    const sat = fxWeek(Date.UTC(2026, 11, 19, 12));
    expect(sat.open).toBe(false);
    expect(sat.next).toBe(Date.UTC(2026, 11, 20, 22));
  });
  it("is open midweek until Friday 5 PM New York", () => {
    const wed = fxWeek(Date.UTC(2026, 11, 16, 12));
    expect(wed).toEqual({ open: true, next: Date.UTC(2026, 11, 18, 22) });
  });
});
