import "server-only";
import {
  CATEGORY_LABELS,
  formatEvent,
  NOTIFY_CATEGORIES,
  severityRank,
  type NotifyCategory,
  type NotifyEvent,
  type NotifySeverity,
} from "@/lib/notify";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { env } from "./env";
import { logger, redact } from "./log";
import { sendTelegram, TelegramError, telegramStatus } from "./telegram";

const log = logger("notify");

/** The same key is sent at most once in this long; repeats are counted into the next message. */
const QUIET_MS = 15 * 60_000;
/** An incident still open after this long is sent again as a reminder. */
const REMIND_MS = 60 * 60_000;
const ATTEMPTS = 3;

interface Delivery {
  time: number;
  category: NotifyCategory;
  severity: NotifySeverity;
  title: string;
  status: "sent" | "failed" | "suppressed" | "filtered" | "off";
  error?: string;
}
interface Incident {
  event: NotifyEvent;
  openedAt: number;
  remindedAt: number;
}
interface State {
  lastSent: Map<string, { at: number; repeats: number }>;
  incidents: Map<string, Incident>;
  log: Delivery[];
}
const g = globalThis as unknown as { __notify?: State };
const state: State = (g.__notify ??= { lastSent: new Map(), incidents: new Map(), log: [] });

const ist = (ms: number) => `${formatIstDay(ms)} ${formatIstTime(ms)} IST`;

function record(d: Delivery) {
  state.log = [d, ...state.log].slice(0, 50);
}

/** Which categories and severities the owner wants on Telegram, from the server's settings. */
function wants(e: NotifyEvent): boolean {
  const cfg = env();
  const min = cfg.TELEGRAM_ALERT_MIN_SEVERITY;
  const cats = cfg.TELEGRAM_ALERT_CATEGORIES.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (severityRank(e.severity) < severityRank(min)) return false;
  return !cats.length || cats.includes(e.category);
}

const retryable = (e: unknown) => !(e instanceof TelegramError) || e.status >= 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function deliver(text: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let last = "";
  for (let i = 0; i < ATTEMPTS; i++) {
    try {
      await sendTelegram(text);
      return { ok: true };
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
      if (!retryable(e) || i === ATTEMPTS - 1) break;
      await sleep(1000 * 3 ** i);
    }
  }
  return { ok: false, error: redact(last) };
}

/**
 * Sends one event to Telegram, if it is on and the owner wants this kind. Never throws and never blocks
 * trading: callers may fire and forget. Repeats of the same key are held back for a quiet window and
 * counted into the next message.
 */
export async function notify(
  e: NotifyEvent,
  /** force: a test, sent whatever the filters and quiet window. ownerChose: the browser already applied the owner's filters. */
  opts: { force?: boolean; ownerChose?: boolean } = {},
): Promise<Delivery["status"]> {
  const base = { time: e.time, category: e.category, severity: e.severity, title: e.title };
  try {
    if (!telegramStatus().configured) {
      record({ ...base, status: "off" });
      return "off";
    }
    if (!opts.force && !opts.ownerChose && !wants(e)) {
      record({ ...base, status: "filtered" });
      return "filtered";
    }
    const now = Date.now();
    let repeats = 0;
    if (e.key && !opts.force) {
      const prev = state.lastSent.get(e.key);
      if (prev && now - prev.at < QUIET_MS) {
        prev.repeats++;
        record({ ...base, status: "suppressed" });
        return "suppressed";
      }
      repeats = prev?.repeats ?? 0;
      state.lastSent.set(e.key, { at: now, repeats: 0 });
      if (state.lastSent.size > 500) state.lastSent.delete(state.lastSent.keys().next().value!);
    }
    const r = await deliver(formatEvent(e, ist(e.time), repeats));
    record({ ...base, status: r.ok ? "sent" : "failed", error: r.ok ? undefined : r.error });
    if (!r.ok) log.warn("telegram alert failed", { title: e.title, error: r.error });
    return r.ok ? "sent" : "failed";
  } catch (err) {
    log.warn("notify failed", { error: redact(String(err)) });
    return "failed";
  }
}

/**
 * Marks a problem as ongoing: the first call sends it, later calls send nothing until the reminder
 * interval passes. resolveIncident sends one "resolved" message.
 */
export function openIncident(key: string, e: NotifyEvent) {
  const now = Date.now();
  const cur = state.incidents.get(key);
  if (!cur) {
    state.incidents.set(key, { event: e, openedAt: now, remindedAt: now });
    void notify({ ...e, key: undefined });
    return;
  }
  cur.event = e;
  if (now - cur.remindedAt >= REMIND_MS) {
    cur.remindedAt = now;
    const mins = Math.round((now - cur.openedAt) / 60_000);
    void notify({
      ...e,
      key: undefined,
      title: `Still unresolved: ${e.title}`,
      fields: [...e.fields, ["Ongoing for", `${mins} minutes`]],
    });
  }
}

export function resolveIncident(key: string, note?: string) {
  const cur = state.incidents.get(key);
  if (!cur) return;
  state.incidents.delete(key);
  // Resolutions are info, but they follow the problem: sent when the problem itself was wanted.
  if (!wants(cur.event)) return;
  const mins = Math.round((Date.now() - cur.openedAt) / 60_000);
  void notify(
    {
      ...cur.event,
      severity: "info",
      key: undefined,
      title: `Resolved: ${cur.event.title}`,
      fields: [
        ...cur.event.fields.filter(([k]) => k !== "Status" && k !== "Reason"),
        ["Status", note ?? "Back to normal"],
        ["Lasted", `${mins} minutes`],
      ],
      action: undefined,
      time: Date.now(),
    },
    { ownerChose: true },
  );
}

/** For the Alert center: recent deliveries and open incidents, never the token or chat. */
export function notifyStatus() {
  const cfg = env();
  return {
    minSeverity: cfg.TELEGRAM_ALERT_MIN_SEVERITY,
    categories: cfg.TELEGRAM_ALERT_CATEGORIES
      ? cfg.TELEGRAM_ALERT_CATEGORIES.split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [...NOTIFY_CATEGORIES],
    incidents: [...state.incidents.values()].map((i) => ({
      title: i.event.title,
      category: CATEGORY_LABELS[i.event.category],
      since: i.openedAt,
    })),
    recent: state.log.slice(0, 20),
  };
}

/** Test hook. */
export function resetNotify() {
  state.lastSent.clear();
  state.incidents.clear();
  state.log = [];
}
