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
    expect(hi).toMatchObject({ label: "Higher than 0.3%", effect: "Dollar up → Gold down", currencyUp: true });
    expect(lo.effect).toBe("Dollar down → Gold up");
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
    const gbp = [ev({ time: 250, currency: "GBP", title: "GDP" }), ...evs];
    expect(nextHighImpact(gbp, 150)!.event.title).toBe("GDP");
    expect(nextHighImpact(gbp, 150, "USD")!.event.title).toBe("CPI");
  });
});

describe("getCalendar", () => {
  it("makes a request that arrives mid-fetch wait for that fetch", async () => {
    const { vi } = await import("vitest");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchMock = vi.fn(async (url: unknown) => {
      void url;
      await gate;
      return new Response(
        JSON.stringify([
          {
            title: "CPI m/m",
            country: "USD",
            date: "2026-12-15T08:30:00-05:00",
            impact: "High",
            forecast: "",
            previous: "",
          },
        ]),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      (globalThis as { __calendar?: unknown }).__calendar = undefined;
      vi.resetModules();
      const { getCalendar } = await import("@/server/calendar/service");
      const first = getCalendar();
      const second = getCalendar();
      release();
      const [a, b] = await Promise.all([first, second]);
      expect(a.events).toHaveLength(1);
      expect(b.events).toHaveLength(1);
      expect(b.fetchedAt).not.toBeNull();
      // One fetch per calendar URL, not one per request.
      const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
      expect(new Set(urls).size).toBe(urls.length);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
