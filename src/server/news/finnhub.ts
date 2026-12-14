import "server-only";
import { z } from "zod";
import { tagNews } from "@/lib/news-tags";
import type { NewsItem } from "@/lib/types";
import { joinUrl } from "@/lib/url";

const item = z.object({
  id: z.coerce.number(),
  datetime: z.coerce.number(),
  headline: z.string(),
  summary: z.string().optional().default(""),
  source: z.string().optional().default(""),
  url: z.string().url(),
  category: z.string().optional(),
});

export class FinnhubError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Finnhub market news for one category ("general", "forex", "crypto", "merger"). */
export async function finnhubNews(baseUrl: string, key: string, category: string): Promise<NewsItem[]> {
  const url = joinUrl(baseUrl, "/news");
  url.searchParams.set("category", category);
  const res = await fetch(url, {
    // Header, not the URL, so the key stays out of access logs.
    headers: { "X-Finnhub-Token": key, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new FinnhubError(res.status, `Finnhub HTTP ${res.status} for ${category} news`);
  const body: unknown = await res.json();
  if (!Array.isArray(body)) throw new Error("Unexpected Finnhub news response");
  const out: NewsItem[] = [];
  for (const raw of body) {
    const p = item.safeParse(raw);
    if (!p.success) continue;
    const n = p.data;
    out.push({
      id: `fh-${n.id}`,
      time: n.datetime > 1e12 ? n.datetime : n.datetime * 1000,
      headline: n.headline.trim(),
      summary: n.summary.trim(),
      source: n.source,
      url: n.url,
      tags: tagNews(`${n.headline} ${n.summary}`)
        .concat(category === "crypto" ? ["BTCUSD"] : [])
        .filter((t, i, a) => a.indexOf(t) === i),
    });
  }
  return out;
}
