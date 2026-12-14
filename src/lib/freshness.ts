import type { FeedState, InstrumentSnapshot } from "./types";

/**
 * Client-side view of an instrument's state: the server's state, downgraded when the browser
 * stream is down or the last update has aged past the server's stale threshold.
 */
export function effectiveState(snap: InstrumentSnapshot | undefined, streamConnected: boolean, now: number): FeedState {
  if (!streamConnected) return "disconnected";
  if (!snap) return "connecting";
  if (snap.state === "live" || snap.state === "delayed") {
    if (snap.updatedAt === null || now - snap.updatedAt > snap.staleAfterMs) return "stale";
  }
  return snap.state;
}

export const STATE_LABEL: Record<FeedState, string> = {
  live: "Live",
  delayed: "Delayed",
  closed: "Closed",
  stale: "Stale",
  connecting: "Connecting",
  disconnected: "Disconnected",
  unconfigured: "No feed",
};

/** True when a price is current enough to trade against or compute P&L from. */
export const isUsable = (s: FeedState) => s === "live" || s === "delayed" || s === "closed";
