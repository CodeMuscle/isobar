import { z } from "zod";

/** What the language model writes. Numbers it may quote come from the facts it is given. */
export const aiNarrativeSchema = z.object({
  bias: z.enum(["Bullish", "Bearish", "Neutral"]),
  headline: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(1200),
  bullCase: z.string().trim().max(600),
  bearCase: z.string().trim().max(600),
  levels: z
    .array(z.object({ price: z.number().finite(), note: z.string().trim().max(160) }))
    .transform((v) => v.slice(0, 6)),
  watch: z.array(z.string().trim().max(240)).transform((v) => v.slice(0, 5)),
  risks: z.array(z.string().trim().max(240)).transform((v) => v.slice(0, 5)),
});
export type AiNarrative = z.infer<typeof aiNarrativeSchema>;

/** The same shape as JSON Schema, for providers' structured-output modes. */
export const AI_NARRATIVE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["bias", "headline", "summary", "bullCase", "bearCase", "levels", "watch", "risks"],
  properties: {
    bias: { type: "string", enum: ["Bullish", "Bearish", "Neutral"] },
    headline: { type: "string", description: "One line, under 120 characters." },
    summary: { type: "string", description: "Three to five sentences on where gold stands and why." },
    bullCase: { type: "string", description: "What would make gold rise, with the trigger level." },
    bearCase: { type: "string", description: "What would make gold fall, with the trigger level." },
    levels: {
      type: "array",
      description: "Up to six price levels from the facts, each with a short note.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["price", "note"],
        properties: { price: { type: "number" }, note: { type: "string" } },
      },
    },
    watch: { type: "array", description: "Up to five things to watch today.", items: { type: "string" } },
    risks: { type: "array", description: "Up to five risks or reasons for caution.", items: { type: "string" } },
  },
} as const;

export type AiProvider = "claude" | "gemini" | "groq";
export const AI_PROVIDER_LABEL: Record<AiProvider, string> = { claude: "Claude", gemini: "Gemini", groq: "Groq" };

export interface AiBriefResponse {
  /** The provider that wrote the current brief, else the first one with a key; null when no key is set. */
  provider: AiProvider | null;
  /** Every provider with a key, in the order the server tries them. */
  providers?: AiProvider[];
  model: string | null;
  narrative: AiNarrative | null;
  /** Gold price the narrative was written at. */
  price: number | null;
  /** Epoch ms the narrative was written. */
  writtenAt: number | null;
  /** Epoch ms after which the server writes a fresh one. */
  nextAt: number | null;
  error?: string;
}

/** Drops levels the model made up: anything further than 8% from the price it was given. */
export function keepPlausibleLevels(n: AiNarrative, price: number): AiNarrative {
  return { ...n, levels: n.levels.filter((l) => Math.abs(l.price - price) / price < 0.08) };
}
