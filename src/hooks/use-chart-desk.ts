"use client";

import { formatNumber } from "@/lib/format";
import type { Candle, FeedState, InstrumentSnapshot } from "@/lib/types";
import { pushAlert } from "./use-account";
import { armedStore, type ArmedOrder } from "./use-insights";
import { executeOpen } from "./use-trading";

const BAR = 300;

/**
 * Checks armed chart orders against closed 5M gold bars. An order fires on the first bar, closed after it was
 * armed, whose close is at or beyond its entry line on the armed side; it opens a paper trade at the live price
 * with the drawn stop and target. A touch inside a bar doesn't count: only the close does.
 */
export function chartDeskTick(candles: Candle[], snap: InstrumentSnapshot | undefined, feed: FeedState, now: number) {
  const armed = armedStore.get().items.filter((o) => o.status === "armed");
  if (!armed.length || !candles.length) return;
  const nowSec = Math.floor(now / 1000);
  const closed = candles.filter((c) => c.time + BAR <= nowSec);
  for (const o of armed) {
    const bars = closed.filter((c) => c.time * 1000 >= o.createdAt && c.time > (o.lastBar ?? 0));
    if (!bars.length) continue;
    const hit = bars.find((c) => (o.when === "above" ? c.close >= o.entry : c.close <= o.entry));
    if (!hit) {
      update(o.id, { lastBar: bars[bars.length - 1].time });
      continue;
    }
    const px = snap?.price ?? null;
    if (px !== null && (o.side > 0 ? px >= o.target || px <= o.stop : px <= o.target || px >= o.stop)) {
      const note = `The price (${formatNumber(px, 2)}) was already past the ${
        (o.side > 0 ? px >= o.target : px <= o.target) ? "target" : "stop"
      } when the 5M close crossed the line, so no trade was opened.`;
      update(o.id, { lastBar: hit.time, status: "refused", note, doneAt: now });
      pushAlert(
        "exec",
        `Chart desk: ${o.side > 0 ? "BUY" : "SELL"} XAUUSD at ${formatNumber(o.entry, 2)} not opened. ${note}`,
        `desk:${o.id}`,
      );
      continue;
    }
    const out = executeOpen(
      {
        symbol: "XAUUSD",
        side: o.side,
        stop: o.stop,
        target: o.target,
        strategy: "Chart desk",
        tf: "5m",
        origin: "desk",
        requested: o.entry,
        note: `Armed line ${formatNumber(o.entry, 2)}; 5M close ${formatNumber(hit.close, 2)}`,
      },
      snap,
      feed,
    );
    update(o.id, {
      lastBar: hit.time,
      status: out.ok ? "filled" : "refused",
      note: out.ok ? `Filled at ${formatNumber(out.position.entry, 2)}` : out.error,
      doneAt: now,
    });
    pushAlert(
      "exec",
      out.ok
        ? `Chart desk: ${o.side > 0 ? "BUY" : "SELL"} XAUUSD filled at ${formatNumber(out.position.entry, 2)} after a 5M close ${o.when} ${formatNumber(o.entry, 2)}`
        : `Chart desk: ${o.side > 0 ? "BUY" : "SELL"} XAUUSD at ${formatNumber(o.entry, 2)} was not executed. ${out.error}`,
      `desk:${o.id}`,
    );
  }
}

function update(id: string, patch: Partial<ArmedOrder>) {
  armedStore.set((s) => ({ items: s.items.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
}
