import "server-only";
import type { NewsItem, NewsResponse } from "@/lib/types";
import { env } from "../env";
import { logger } from "../log";
import { FinnhubError, finnhubNews } from "./finnhub";

const log = logger("news");

const KEEP = 80;

interface State {
  items: NewsItem[];
  fetchedAt: number | null;
  error?: string;
  inflight?: Promise<void>;
  lastAttempt: number;
  blockedUntil: number;
}

const g = globalThis as unknown as { __news?: State };
const state = (g.__news ??= { items: [], fetchedAt: null, lastAttempt: 0, blockedUntil: 0 });

async function refresh(key: string) {
  const cfg = env();
  state.lastAttempt = Date.now();
  const cats = cfg.NEWS_CATEGORIES.split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const results = await Promise.allSettled(cats.map((c) => finnhubNews(cfg.FINNHUB_REST_URL, key, c)));
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  for (const f of failures) {
    if (f.reason instanceof FinnhubError && f.reason.status === 429) state.blockedUntil = Date.now() + 60_000;
  }
  if (failures.length === results.length) {
    state.error = String(failures[0]?.reason?.message ?? "Finnhub unavailable");
    log.warn("news fetch failed", { error: state.error });
    return;
  }
  const byId = new Map(state.items.map((n) => [n.id, n]));
  // Same story under two categories: keep one, with both categories' tags.
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const n of r.value) {
      const prev = byId.get(n.id);
      byId.set(n.id, prev ? { ...n, tags: [...new Set([...prev.tags, ...n.tags])] } : n);
    }
  }
  const seen = new Set<string>();
  state.items = [...byId.values()]
    .sort((a, b) => b.time - a.time)
    .filter((n) => {
      const k = n.headline.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, KEEP);
  state.fetchedAt = Date.now();
  state.error = failures.length ? `Some categories failed: ${failures[0].reason?.message ?? ""}` : undefined;
  log.info("news refreshed", { items: state.items.length });
}

export async function getNews(): Promise<NewsResponse> {
  const cfg = env();
  const key = cfg.FINNHUB_API_KEY;
  const refreshMs = Math.max(30, cfg.NEWS_REFRESH_SECONDS) * 1000;
  if (!key) {
    return { items: [], source: "Finnhub", fetchedAt: null, stale: true, configured: false };
  }
  const now = Date.now();
  const due = state.fetchedAt === null || now - state.fetchedAt > refreshMs;
  if (due && now - state.lastAttempt > 30_000 && now > state.blockedUntil) {
    state.inflight ??= refresh(key).finally(() => {
      state.inflight = undefined;
    });
  }
  // Wait for a fetch already running instead of answering with nothing.
  if (state.inflight) await state.inflight;
  const age = state.fetchedAt === null ? Infinity : Date.now() - state.fetchedAt;
  return {
    items: state.items,
    source: "Finnhub",
    fetchedAt: state.fetchedAt,
    stale: state.fetchedAt === null || age > refreshMs * 5,
    configured: true,
    error: state.error,
  };
}
