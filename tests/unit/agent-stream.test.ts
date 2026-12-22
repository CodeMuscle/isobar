import { describe, expect, it, vi } from "vitest";
import type { AgentContext, AgentStreamEvent } from "@/lib/agent";

vi.mock("@/server/hub", () => ({ hub: () => ({ snapshot: () => [], stats: () => ({}) }) }));
vi.stubEnv("ANTHROPIC_API_KEY", "");
vi.stubEnv("GROQ_API_KEY", "test-groq");
vi.stubEnv("GROQ_MODEL", "test-model");
vi.stubEnv("GEMINI_API_KEY", "test-gemini");
vi.stubEnv("GEMINI_MODEL", "gemini-test");

const sse = (events: unknown[]) =>
  new Response(events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });
const groqDelta = (delta: object) => ({ choices: [{ index: 0, delta }] });

const calls: { url: string; body: { stream?: boolean } }[] = [];
let answer: (url: string, n: number) => Response;
vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
  calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
  return answer(url, calls.length);
});

const { askAgent } = await import("@/server/agent");

const ctx: AgentContext = {
  account: {
    startBalance: 10000,
    balance: 10000,
    equity: 10000,
    floating: 0,
    bookedToday: 0,
    tradesToday: 0,
    maxTrades: 5,
    consecutiveLosses: 0,
  },
  open: [],
  closed: [],
  guard: {
    lock: null,
    sequenceRule: false,
    sequence: null,
    checks: [],
    block: null,
    rules: { requireStop: false, minRR: 0, maxRiskPct: 0 },
  },
  priceAlerts: [],
  telegram: false,
};
const ask = async (provider: "groq" | "gemini") => {
  const events: AgentStreamEvent[] = [];
  const out = await askAgent([{ role: "user", content: "How is my account?" }], ctx, Date.now(), {
    provider,
    onEvent: (e) => events.push(e),
  });
  return { out, events };
};

describe("streamed agent replies", () => {
  it("passes Groq's words on as they come, clears words that led to a tool call, and rebuilds tool calls", async () => {
    calls.length = 0;
    answer = (_url, n) =>
      n === 1
        ? sse([
            groqDelta({ role: "assistant", content: "Let me " }),
            groqDelta({ content: "check." }),
            groqDelta({ tool_calls: [{ index: 0, id: "c1", function: { name: "get_account", arguments: "{" } }] }),
            groqDelta({ tool_calls: [{ index: 0, function: { arguments: "}" } }] }),
            "[DONE]",
          ])
        : sse([groqDelta({ content: "Your balance " }), groqDelta({ content: "is $10,000." }), "[DONE]"]);
    const { out, events } = await ask("groq");
    expect(calls[0].body.stream).toBe(true);
    expect("reply" in out && out.reply).toBe("Your balance is $10,000.");
    expect("tools" in out && out.tools).toEqual(["get_account"]);
    const text = events.filter((e) => e.type === "text" || e.type === "reset" || e.type === "tool").map((e) => e.type);
    expect(text).toEqual(["text", "text", "reset", "tool", "text", "text"]);
  });

  it("still works when the provider answers with plain JSON", async () => {
    calls.length = 0;
    answer = () => Response.json({ choices: [{ message: { role: "assistant", content: "All fine." } }] });
    const { out } = await ask("groq");
    expect("reply" in out && out.reply).toBe("All fine.");
  });

  it("streams Gemini, keeping every part", async () => {
    calls.length = 0;
    answer = () =>
      sse([
        { candidates: [{ content: { parts: [{ text: "thinking", thought: true }] } }] },
        { candidates: [{ content: { parts: [{ text: "Gold is " }] } }] },
        { candidates: [{ content: { parts: [{ text: "steady.", thoughtSignature: "sig" }] } }] },
      ]);
    const { out, events } = await ask("gemini");
    expect(calls[0].url).toContain(":streamGenerateContent?alt=sse");
    expect("reply" in out && out.reply).toBe("Gold is steady.");
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text)).toEqual([
      "Gold is ",
      "steady.",
    ]);
  });

  it("tells the browser to drop half-written words when a provider fails and the next one answers", async () => {
    calls.length = 0;
    answer = (url) =>
      url.includes("gemini") || url.includes("generativelanguage") || url.includes("streamGenerateContent")
        ? new Response("quota", { status: 429 })
        : sse([groqDelta({ content: "From Groq." }), "[DONE]"]);
    const { out, events } = await ask("gemini");
    expect("reply" in out && out.provider).toBe("groq");
    expect(events.map((e) => e.type)).toContain("reset");
  });
});
