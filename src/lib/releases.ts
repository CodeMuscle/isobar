import { z } from "zod";

export const AREAS = ["Trading", "Strategies", "Charts", "AI", "Alerts", "Data", "Platform"] as const;
export type Area = (typeof AREAS)[number];

export const releaseSchema = z.object({
  number: z.number(),
  title: z.string().max(300),
  mergedAt: z.number(),
  area: z.enum(AREAS),
});
export type Release = z.infer<typeof releaseSchema>;

export const releasesSchema = z.object({
  fetchedAt: z.number(),
  repo: z.string(),
  items: z.array(releaseSchema).max(1000),
});
export type Releases = z.infer<typeof releasesSchema>;

// Checked in order: the first area whose words a title contains.
const WORDS: [Area, RegExp][] = [
  ["AI", /\b(ai|agent|brief|gemini|groq|claude|assistant|chat)\b/i],
  ["Alerts", /\b(alert|telegram|notif|banner|toast)/i],
  ["Strategies", /\b(strateg|backtest|runner|plan|setup|scanner|review|turtle|breakout|verdict)/i],
  ["Charts", /\b(chart|overlay|candle|drawing|indicator)/i],
  ["Trading", /\b(trade|trading|position|paper|risk|stop|lock|order|desk|discipline|sizing)/i],
  ["Data", /\b(data|history|price|feed|sync|mt5|calendar|news|histdata|bars?)\b/i],
];

/** The part of the app a release changed, from its title. */
export function areaOf(title: string): Area {
  for (const [area, re] of WORDS) if (re.test(title)) return area;
  return "Platform";
}

const pullSchema = z.object({
  number: z.number(),
  title: z.string(),
  merged_at: z.string().nullable(),
  base: z.object({ ref: z.string() }).optional(),
});

/** Merged pull requests into the default branch, oldest first. */
export function releasesFromPulls(raw: unknown[], branch = "main"): Release[] {
  const out: Release[] = [];
  for (const r of raw) {
    const p = pullSchema.safeParse(r);
    if (!p.success || !p.data.merged_at) continue;
    if (p.data.base && p.data.base.ref !== branch) continue;
    const at = Date.parse(p.data.merged_at);
    if (!Number.isFinite(at)) continue;
    out.push({ number: p.data.number, title: p.data.title.slice(0, 300), mergedAt: at, area: areaOf(p.data.title) });
  }
  return out.sort((a, b) => a.mergedAt - b.mergedAt);
}
