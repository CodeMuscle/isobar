import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatEvent, type NotifyEvent } from "@/lib/notify";

const send = vi.fn();
const cfg = { TELEGRAM_ALERT_MIN_SEVERITY: "warning", TELEGRAM_ALERT_CATEGORIES: "" };
vi.mock("@/server/telegram", () => {
  class TelegramError extends Error {
    constructor(
      message: string,
      public readonly status: number,
    ) {
      super(message);
    }
  }
  return { sendTelegram: (t: string) => send(t), TelegramError, telegramStatus: () => ({ configured: true }) };
});
vi.mock("@/server/env", () => ({ env: () => cfg }));

const { notify, openIncident, resolveIncident, resetNotify, notifyStatus } = await import("@/server/notify");
const { TelegramError } = await import("@/server/telegram");

const event = (over: Partial<NotifyEvent> = {}): NotifyEvent => ({
  category: "execution",
  severity: "critical",
  title: "Trade execution failure",
  fields: [
    ["Instrument", "XAUUSD"],
    ["Strategy", "Strategy A"],
    ["Event", "Order rejected"],
  ],
  action: "Check the execution service and order state.",
  time: Date.UTC(2026, 11, 18, 5, 15),
  ...over,
});

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue(undefined);
  resetNotify();
  cfg.TELEGRAM_ALERT_MIN_SEVERITY = "warning";
  cfg.TELEGRAM_ALERT_CATEGORIES = "";
});

describe("telegram events", () => {
  it("formats an event in the desk's layout, with the real time", () => {
    const text = formatEvent(event(), "Fri 18 Dec 10:45 IST", 2);
    expect(text).toBe(
      [
        "🔴 TRADE EXECUTION FAILURE",
        "",
        "Instrument: XAUUSD",
        "Strategy: Strategy A",
        "Event: Order rejected",
        "Time: Fri 18 Dec 10:45 IST",
        "Repeated 2 more times since the last message.",
        "",
        "Action: Check the execution service and order state.",
      ].join("\n"),
    );
  });

  it("sends a repeat of the same problem once, then counts the repeats into the next message", async () => {
    expect(await notify(event({ key: "k" }))).toBe("sent");
    expect(await notify(event({ key: "k" }))).toBe("suppressed");
    expect(await notify(event({ key: "k" }))).toBe("suppressed");
    expect(send).toHaveBeenCalledTimes(1);
    expect(notifyStatus().recent.map((d) => d.status)).toEqual(["suppressed", "suppressed", "sent"]);
  });

  it("keeps to the server's severity and category settings, unless the owner chose in the browser", async () => {
    expect(await notify(event({ severity: "info" }))).toBe("filtered");
    cfg.TELEGRAM_ALERT_CATEGORIES = "data,agent";
    expect(await notify(event())).toBe("filtered");
    expect(await notify(event({ severity: "info" }), { ownerChose: true })).toBe("sent");
  });

  it("retries a server error a bounded number of times and never throws", async () => {
    vi.useFakeTimers();
    send.mockRejectedValue(new TelegramError("Can't reach Telegram", 502));
    const p = notify(event());
    await vi.runAllTimersAsync();
    expect(await p).toBe("failed");
    expect(send).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it("does not retry a refusal", async () => {
    send.mockRejectedValue(new TelegramError("Telegram refused the message: chat not found", 502 - 100));
    expect(await notify(event())).toBe("failed");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("opens an incident once and sends one message when it resolves", async () => {
    const e = event({ category: "data", title: "Market data warning" });
    openIncident("feed:XAUUSD", e);
    openIncident("feed:XAUUSD", e);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(notifyStatus().incidents).toHaveLength(1);
    resolveIncident("feed:XAUUSD", "XAUUSD is updating again");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toContain("RESOLVED: MARKET DATA WARNING");
    expect(send.mock.calls[1][0]).toContain("Status: XAUUSD is updating again");
    expect(notifyStatus().incidents).toHaveLength(0);
  });
});
