import "server-only";
import { releasesFromPulls, releasesSchema, type Releases } from "@/lib/releases";
import { env } from "./env";
import type { Kv } from "./kv";
import { logger } from "./log";

const log = logger("releases");

const KEY = "report:releases";
/** Fetched again at most this often: GitHub allows 60 unsigned requests an hour. */
const FRESH_MS = 6 * 3600_000;
const PAGES = 5;

async function fetchFromGitHub(repo: string): Promise<Releases> {
  const items = [];
  for (let page = 1; page <= PAGES; page++) {
    const res = await fetch(
      `${env().GITHUB_API_URL}/repos/${repo}/pulls?state=closed&base=main&per_page=100&page=${page}`,
      { headers: { Accept: "application/vnd.github+json", "User-Agent": "isobar-app" }, cache: "no-store" },
    );
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const list = (await res.json()) as unknown;
    if (!Array.isArray(list)) throw new Error("GitHub sent something unexpected");
    items.push(...list);
    if (list.length < 100) break;
  }
  return { fetchedAt: Date.now(), repo, items: releasesFromPulls(items) };
}

/**
 * The app's merged pull requests, kept in the store and fetched again every six hours. If GitHub can't be reached,
 * the last copy is served with the reason.
 */
export async function readReleases(store: Kv | null, now = Date.now()): Promise<Releases & { error?: string }> {
  const repo = env().GITHUB_REPO;
  const raw = store ? await store.get(KEY).catch(() => null) : null;
  const parsed = raw ? releasesSchema.safeParse(JSON.parse(raw)) : null;
  const cached = parsed?.success && parsed.data.repo === repo ? parsed.data : null;
  if (!repo) return { fetchedAt: 0, repo: "", items: [], error: "The app's GitHub repository isn't set (GITHUB_REPO)" };
  if (cached && now - cached.fetchedAt < FRESH_MS) return cached;
  try {
    const fresh = await fetchFromGitHub(repo);
    if (store) await store.set(KEY, JSON.stringify(fresh)).catch(() => undefined);
    return fresh;
  } catch (e) {
    const error = e instanceof Error ? e.message : "GitHub could not be reached";
    log.warn("releases fetch failed", { error });
    return cached ? { ...cached, error } : { fetchedAt: 0, repo, items: [], error };
  }
}
