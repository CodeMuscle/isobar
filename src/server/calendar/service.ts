import "server-only";
import type { CalendarEvent, CalendarResponse } from "@/lib/types";
import { env } from "../env";
import { logger } from "../log";
import { parseForexFactory } from "./forexfactory";

const log = logger("calendar");

interface State {
  events: CalendarEvent[];
  fetchedAt: number | null;
  error?: string;
  inflight?: Promise<void>;
  lastAttempt: number;
}

const g = globalThis as unknown as { __calendar?: State };
const state = (g.__calendar ??= {
  events: [],
  fetchedAt: null,
  lastAttempt: 0,
});

/** Retry a failed fetch no sooner than this, to stay polite to a free upstream. */
const RETRY_MS = 2 * 60_000;

async function fetchAll(): Promise<void> {
  const urls = env()
    .CALENDAR_FF_URLS.split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  state.lastAttempt = Date.now();
  const results = await Promise.allSettled(
    urls.map(async (url) => {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "isobar/1.0",
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      return parseForexFactory(await res.json());
    }),
  );
  // The first URL (this week) is required; later ones (next week) are often not published yet.
  const first = results[0];
  if (!first || first.status === "rejected") {
    state.error = first?.status === "rejected" ? String(first.reason?.message ?? first.reason) : "No calendar URL";
    log.warn("calendar fetch failed", { error: state.error });
    return;
  }
  const byId = new Map<string, CalendarEvent>();
  for (const r of results) if (r.status === "fulfilled") for (const e of r.value) byId.set(e.id, e);
  state.events = [...byId.values()].sort((a, b) => a.time - b.time);
  state.fetchedAt = Date.now();
  state.error = undefined;
  log.info("calendar refreshed", { events: state.events.length });
}

export async function getCalendar(): Promise<CalendarResponse> {
  const refreshMs = env().CALENDAR_REFRESH_SECONDS * 1000;
  const due = state.fetchedAt === null || Date.now() - state.fetchedAt > refreshMs;
  const mayRetry = Date.now() - state.lastAttempt > RETRY_MS;
  if (due && mayRetry) {
    state.inflight ??= fetchAll().finally(() => {
      state.inflight = undefined;
    });
  }
  // A request that arrives while a fetch is running waits for it, rather than answering "never fetched".
  if (state.inflight) await state.inflight;
  const age = state.fetchedAt === null ? Infinity : Date.now() - state.fetchedAt;
  return {
    events: state.events,
    source: "Forex Factory weekly export (faireconomy.media)",
    fetchedAt: state.fetchedAt,
    stale: Boolean(state.error) || age > refreshMs * 3,
    hasActuals: state.events.some((e) => e.actual !== null),
    error: state.error,
  };
}
