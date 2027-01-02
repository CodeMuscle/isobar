import { describe, expect, it } from "vitest";
import { findPage, parseVoiceCommand, WAKE } from "@/lib/voice";

const PAGES = [
  { href: "/", label: "Gold overview" },
  { href: "/positions", label: "Open positions" },
  { href: "/risk-sizing", label: "Risk & position sizing" },
  { href: "/risk-guard", label: "Risk guard / kill switch" },
  { href: "/pnl", label: "P&L dashboard" },
];
const p = (s: string) => parseVoiceCommand(s, PAGES);

describe("voice commands", () => {
  it("opens pages by name, alias or part of the name", () => {
    expect(p("Open positions")).toEqual({ kind: "go", href: "/positions", label: "Open positions" });
    expect(p("go to the kill switch")).toMatchObject({ href: "/risk-guard" });
    expect(p("show me P&L")).toMatchObject({ href: "/pnl" });
    expect(p("take me to position sizing page")).toMatchObject({ href: "/risk-sizing" });
    expect(p("open home")).toMatchObject({ href: "/" });
    expect(findPage("xyz", PAGES)).toBeNull();
  });

  it("runs theme and assistant commands without the AI", () => {
    expect(p("dark mode")).toEqual({ kind: "theme", theme: "dark" });
    expect(p("Switch to light theme.")).toEqual({ kind: "theme", theme: "light" });
    expect(p("new chat")).toEqual({ kind: "new-chat" });
    expect(p("close the assistant")).toEqual({ kind: "close" });
    expect(p("never mind")).toEqual({ kind: "cancel" });
  });

  it("sends everything else to the agent as said, trades included", () => {
    expect(p("What's the gold setup right now?")).toEqual({ kind: "ask", text: "What's the gold setup right now?" });
    expect(p("buy half a lot of gold")).toEqual({ kind: "ask", text: "buy half a lot of gold" });
    // "open" with no page it knows is a question, not a guess.
    expect(p("open a long trade at 4000")).toMatchObject({ kind: "ask" });
  });

  it("hears the wake phrase and drops it", () => {
    expect(WAKE.test("Hey Isobar, dark mode")).toBe(true);
    expect(WAKE.test("okay isobar")).toBe(true);
    expect(WAKE.test("is the bar open")).toBe(false);
    expect(p("Hey Isobar, open positions")).toMatchObject({ kind: "go", href: "/positions" });
    expect(p("Hey Isobar")).toBeNull();
  });
});
