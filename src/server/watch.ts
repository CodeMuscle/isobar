import "server-only";
import { checkCandles, SEVERE } from "@/lib/candle-quality";
import { instrumentMeta, tfSeconds } from "@/lib/instruments";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { Candle, HistoryTf, InstrumentId, InstrumentSnapshot } from "@/lib/types";
import { notify, openIncident, resolveIncident } from "./notify";

/** A feed counts as down after this long disconnected or stale; short blips are normal reconnects. */
const DOWN_AFTER_MS = 3 * 60_000;
/** A live feed that hasn't moved in this long, with its market open, is treated as stale. */
const SILENT_AFTER_MS = 5 * 60_000;
const CHECK_MS = 30_000;

const ist = (ms: number) => `${formatIstDay(ms)} ${formatIstTime(ms)} IST`;

/**
 * Watches the server's own feeds and opens an incident (Telegram, once, then hourly reminders) when one
 * stays down, and resolves it when it recovers. Returns a stop function.
 */
export function watchFeeds(snapshot: () => InstrumentSnapshot[], source: (id: InstrumentId) => string) {
  const badSince = new Map<InstrumentId, number>();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const s of snapshot()) {
      if (s.state === "unconfigured") continue;
      const silent =
        s.state === "live" && s.marketOpen !== false && s.updatedAt !== null && now - s.updatedAt > SILENT_AFTER_MS;
      const bad = s.state === "disconnected" || s.state === "stale" || silent;
      if (!bad) {
        badSince.delete(s.id);
        resolveIncident(`feed:${s.id}`, `${s.id} is updating again`);
        continue;
      }
      const since = badSince.get(s.id) ?? now;
      badSince.set(s.id, since);
      if (now - since < DOWN_AFTER_MS) continue;
      openIncident(`feed:${s.id}`, {
        category: "data",
        severity: s.id === "XAUUSD" ? "critical" : "warning",
        title: "Market data warning",
        fields: [
          ["Instrument", `${instrumentMeta(s.id).name} (${s.id})`],
          ["Source", source(s.id) || "unknown"],
          ["Event", silent ? "No new prices while the market is open" : `Feed ${s.state}`],
          ["Last update", s.updatedAt ? ist(s.updatedAt) : "none received"],
          ["Status", "Trading data may be unreliable"],
          ...(s.message ? ([["Reason", s.message.slice(0, 200)]] as [string, string][]) : []),
        ],
        action: "Check the data feed before taking new trades.",
        time: since,
      });
    }
  }, CHECK_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Checks fresh candles and sends a data-quality warning for faults that would spoil analysis or a backtest. */
export function reportCandleQuality(id: InstrumentId, tf: HistoryTf, candles: Candle[], source: string) {
  if (!candles.length) return;
  const q = checkCandles(candles, tf === "1d" ? 86_400 : tf === "4h" ? 14_400 : tfSeconds(tf));
  for (const issue of q.issues) {
    if (!SEVERE.has(issue.kind)) continue;
    void notify({
      category: "data",
      severity: "warning",
      title: "Market data quality",
      fields: [
        ["Instrument", id],
        ["Timeframe", tf],
        ["Source", source],
        ["Event", issue.detail],
        ["Cases", String(issue.count)],
        ["First at", ist(issue.first * 1000)],
      ],
      action: "Charts, signals and backtests on this timeframe may be wrong until the source corrects it.",
      time: Date.now(),
      key: `candles:${id}:${tf}:${issue.kind}`,
    });
  }
}
