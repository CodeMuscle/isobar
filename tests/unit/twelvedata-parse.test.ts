import { describe, expect, it } from "vitest";
import { parseBatch, parseTdDatetime, priceResponse, toCandles, TwelveDataError } from "@/server/twelvedata/parse";

describe("Twelve Data parsing", () => {
  it("parses single and batch price responses, including per-symbol errors", () => {
    const one = parseBatch({ price: "4171.05" }, ["XAU/USD"], priceResponse);
    expect(one.get("XAU/USD")).toEqual({ price: 4171.05 });

    const many = parseBatch(
      { "XAU/USD": { price: "1" }, NDX: { status: "error", code: 403, message: "plan" } },
      ["XAU/USD", "NDX"],
      priceResponse,
    );
    expect(many.get("XAU/USD")).toEqual({ price: 1 });
    const err = many.get("NDX");
    expect(err).toBeInstanceOf(TwelveDataError);
    expect((err as TwelveDataError).isPlanOrAuth).toBe(true);
  });

  it("parses UTC datetimes and sorts candles ascending", () => {
    expect(parseTdDatetime("2026-12-14 10:05:00")).toBe(Date.UTC(2026, 11, 14, 10, 5) / 1000);
    expect(parseTdDatetime("2026-12-14")).toBe(Date.UTC(2026, 11, 14) / 1000);
    const c = toCandles({
      values: [
        { datetime: "2026-12-14 10:05:00", open: 2, high: 3, low: 1, close: 2 },
        { datetime: "2026-12-14 10:00:00", open: 1, high: 2, low: 1, close: 2 },
      ],
    });
    expect(c.map((k) => k.time)).toEqual([Date.UTC(2026, 11, 14, 10, 0) / 1000, Date.UTC(2026, 11, 14, 10, 5) / 1000]);
  });

  it("rejects non-numeric prices", () => {
    const out = parseBatch({ price: "n/a" }, ["X"], priceResponse);
    expect(out.get("X")).toBeInstanceOf(Error);
  });
});
