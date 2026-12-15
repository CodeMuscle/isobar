import { describe, expect, it } from "vitest";
import { aiNarrativeSchema, keepPlausibleLevels } from "@/lib/ai-brief";
import { rankGeminiModels, rankGroqModels } from "@/server/ai-brief";

describe("AI brief", () => {
  it("prefers the newest stable Flash, then previews, then Flash-Lite", () => {
    expect(
      rankGeminiModels([
        "gemini-2.5-flash",
        "gemini-3.6-flash-lite",
        "gemini-3.6-flash",
        "gemini-3.8-flash-preview-09-2026",
        "gemini-3.6-flash-image",
        "gemini-3.6-pro",
        "gemini-embedding-001",
      ]),
    ).toEqual(["gemini-3.6-flash", "gemini-2.5-flash", "gemini-3.8-flash-preview-09-2026", "gemini-3.6-flash-lite"]);
  });

  it("ranks Groq's chat models and leaves out speech, guard and agent models", () => {
    expect(
      rankGroqModels([
        "whisper-large-v3",
        "llama-3.1-8b-instant",
        "meta-llama/llama-guard-4-12b",
        "groq/compound",
        "some-new-model",
        "llama-3.3-70b-versatile",
        "openai/gpt-oss-120b",
      ]),
    ).toEqual(["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant", "some-new-model"]);
  });

  it("drops levels the model made up and caps the lists", () => {
    const n = aiNarrativeSchema.parse({
      bias: "Bullish",
      headline: "h",
      summary: "s",
      bullCase: "b",
      bearCase: "b",
      levels: [
        { price: 4200, note: "near" },
        { price: 1000, note: "invented" },
      ],
      watch: ["1", "2", "3", "4", "5", "6"],
      risks: [],
    });
    expect(n.watch).toHaveLength(5);
    expect(keepPlausibleLevels(n, 4180).levels.map((l) => l.note)).toEqual(["near"]);
  });

  it("refuses a reply that isn't the brief's shape", () => {
    expect(aiNarrativeSchema.safeParse({ bias: "Up", headline: "x" }).success).toBe(false);
  });
});
