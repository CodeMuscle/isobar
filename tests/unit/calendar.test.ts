import { describe, expect, it } from "vitest";
import { nextHighImpact, outcomesFor } from "@/lib/outcomes";
import { parseForexFactory } from "@/server/calendar/forexfactory";
import type { CalendarEvent } from "@/lib/types";

describe("parseForexFactory", () => {
  it("normalises rows and drops bad ones", () => {
    const out = parseForexFactory([
      {
        title: "CPI m/m",
        country: "USD",
        date: "2026-12-15T08:30:00-05:00",
        impact: "High",
        forecast: "0.3%",
        previous: "0.2%",
      },
      {
        title: "Bank Holiday",
        country: "JPY",
        date: "2026-12-15T00:00:00-05:00",
        impact: "Holiday",
        forecast: "",
        previous: "",
      },
      { title: "Broken", country: "EUR", date: "not a date", impact: "High" },
      { nope: true },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      time: Date.UTC(2026, 11, 15, 13, 30),
      currency: "USD",
      impact: "high",
      forecast: "0.3%",
      actual: null,
    });
    expect(out[1].forecast).toBeNull();
  });
});

const ev = (p: Partial<CalendarEvent>): CalendarEvent => ({
  id: Math.random().toString(),
  time: 0,
  currency: "USD",
  title: "CPI m/m",
  impact: "high",
  forecast: "0.3%",
  previous: "0.2%",
  actual: null,
  ...p,
});

describe("outcomes", () => {
  it("reads a USD beat as dollar up, gold down", () => {
    const [hi, lo] = outcomesFor(ev({}))!;
    expect(hi).toMatchObject({ label: "Higher than 0.3%", effect: "Dollar up, gold down", currencyUp: true });
    expect(lo.effect).toBe("Dollar down, gold up");
  });
  it("inverts labour-slack releases", () => {
    const [hi] = outcomesFor(ev({ title: "Unemployment Rate" }))!;
    expect(hi.currencyUp).toBe(false);
  });
  it("has no read without a forecast", () => {
    expect(outcomesFor(ev({ forecast: null }))).toBeNull();
  });
  it("finds the next high-impact group", () => {
    const evs = [
      ev({ time: 100, impact: "high" }),
      ev({ time: 200, impact: "medium" }),
      ev({ time: 300, title: "CPI" }),
      ev({ time: 300, title: "Core CPI" }),
    ];
    const n = nextHighImpact(evs, 150)!;
    expect(n.event.time).toBe(300);
    expect(n.group.map((e) => e.title)).toEqual(["CPI", "Core CPI"]);
    expect(nextHighImpact(evs, 400)).toBeNull();
  });
});
