import { describe, expect, it } from "vitest";
import { alertDirection } from "@/hooks/use-account";

// Moving, adding and removing on the chart are covered in tests/e2e/chart-alerts.spec.ts (the store needs a browser).
describe("price alerts on the chart", () => {
  it("waits for a rise when set above the price, and a fall when set below", () => {
    expect(alertDirection(4180, 4171)).toBe("above");
    expect(alertDirection(4160, 4171)).toBe("below");
  });
});
