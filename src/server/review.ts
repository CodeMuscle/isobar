import "server-only";
import { z } from "zod";
import {
  byMonth,
  decodeBars,
  encodeBars,
  mergeBars,
  MONTH_RE,
  reviewReportSchema,
  type ReviewReport,
} from "@/lib/review";
import type { Candle } from "@/lib/types";
import type { Kv } from "./kv";

/** Gold's 5M history by month, for the daily strategy review. Kept without expiry. */
const barsKey = (month: string) => `review:m5:${month}`;
const INDEX_KEY = "review:index";
const PREV_KEY = "review:report:prev";
const REPORT_KEY = "review:report";
const MERGED_KEY = "review:merged-at";
/** The runner adds its latest bars at most this often. */
const MERGE_EVERY_MS = 55 * 60_000;

const indexSchema = z.record(z.string(), z.number());
export type HistoryIndex = z.infer<typeof indexSchema>;

/** Each stored month and how many bars it holds. */
export async function readIndex(store: Kv): Promise<HistoryIndex> {
  const raw = await store.get(INDEX_KEY);
  const p = indexSchema.safeParse(raw ? JSON.parse(raw) : {});
  return p.success ? p.data : {};
}

export async function readMonth(store: Kv, month: string): Promise<Candle[]> {
  if (!MONTH_RE.test(month)) return [];
  return decodeBars((await store.get(barsKey(month))) ?? "") ?? [];
}

/** Merges `bars` into their months (new bars win) and updates the index. */
export async function saveBars(store: Kv, bars: Candle[]): Promise<HistoryIndex> {
  const index = await readIndex(store);
  for (const [month, list] of byMonth(bars)) {
    const merged = mergeBars(await readMonth(store, month), list);
    await store.set(barsKey(month), encodeBars(merged));
    index[month] = merged.length;
  }
  await store.set(INDEX_KEY, JSON.stringify(index));
  return index;
}

/**
 * Called by the runner on every tick: about once an hour, keeps the closed 5M bars it just read, so the history
 * stays complete between uploads. Bars from a stale feed are left out.
 */
export async function keepLiveBars(store: Kv, bars: Candle[], now: number): Promise<number> {
  const last = Number((await store.get(MERGED_KEY)) ?? 0);
  if (now - last < MERGE_EVERY_MS) return 0;
  const closed = bars.filter((b) => b.time % 300 === 0 && b.time * 1000 + 300_000 <= now);
  if (!closed.length) return 0;
  await saveBars(store, closed);
  await store.set(MERGED_KEY, String(now));
  return closed.length;
}

export async function readReport(store: Kv): Promise<ReviewReport | null> {
  const raw = await store.get(REPORT_KEY);
  if (!raw) return null;
  const p = reviewReportSchema.safeParse(JSON.parse(raw));
  return p.success ? p.data : null;
}

/** The report before the latest one, for "since the last review". */
export async function readPreviousReport(store: Kv): Promise<ReviewReport | null> {
  const raw = await store.get(PREV_KEY);
  if (!raw) return null;
  const p = reviewReportSchema.safeParse(JSON.parse(raw));
  return p.success ? p.data : null;
}

/** Stores a report; the one it replaces becomes the previous report. */
export async function saveReport(store: Kv, report: ReviewReport) {
  const old = await store.get(REPORT_KEY);
  if (old) await store.set(PREV_KEY, old);
  await store.set(REPORT_KEY, JSON.stringify(report));
}
