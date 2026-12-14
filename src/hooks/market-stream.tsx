"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { InstrumentId, InstrumentSnapshot, StreamEvent } from "@/lib/types";

type UpdateListener = (snap: InstrumentSnapshot) => void;

interface StreamState {
  connected: boolean;
  instruments: Partial<Record<InstrumentId, InstrumentSnapshot>>;
  clockSkewMs: number;
}

interface MarketStream {
  /** Called for every price/state update as it arrives (for incremental consumers like the chart). */
  onUpdate: (fn: UpdateListener) => () => void;
  connected: boolean;
  instruments: Partial<Record<InstrumentId, InstrumentSnapshot>>;
  /** Server clock minus browser clock, so staleness isn't skewed by a wrong local clock. */
  clockSkewMs: number;
}

const Ctx = createContext<MarketStream>({
  connected: false,
  instruments: {},
  clockSkewMs: 0,
  onUpdate: () => () => {},
});

const WATCHDOG_MS = 40_000; // server pings every 15s

export function MarketStreamProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<StreamState>({
    connected: false,
    instruments: {},
    clockSkewMs: 0,
  });
  const lastMsg = useRef(0);
  const listeners = useRef(new Set<UpdateListener>());
  const onUpdate = useCallback((fn: UpdateListener) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let rotating = false;

    const open = () => {
      es = new EventSource("/api/stream");
      es.onopen = () => {
        rotating = false;
      };
      es.onmessage = (m) => {
        lastMsg.current = Date.now();
        let ev: StreamEvent;
        try {
          ev = JSON.parse(m.data) as StreamEvent;
        } catch {
          return;
        }
        if (ev.type === "rotate") {
          // Planned hand-over: reconnect at once without flagging the feed as down.
          rotating = true;
          es?.close();
          open();
          return;
        }
        if (ev.type === "update") listeners.current.forEach((l) => l(ev.instrument));
        if (ev.type === "snapshot") ev.instruments.forEach((i) => listeners.current.forEach((l) => l(i)));
        setState((s) => {
          if (ev.type === "snapshot") {
            const instruments: StreamState["instruments"] = {};
            for (const i of ev.instruments) instruments[i.id] = i;
            return {
              connected: true,
              instruments,
              clockSkewMs: ev.serverTime - Date.now(),
            };
          }
          if (ev.type === "update") {
            return {
              ...s,
              connected: true,
              instruments: {
                ...s.instruments,
                [ev.instrument.id]: ev.instrument,
              },
            };
          }
          return s.connected ? { ...s, clockSkewMs: ev.serverTime - Date.now() } : { ...s, connected: true };
        });
      };
      es.onerror = () => {
        if (rotating) return;
        // EventSource retries by itself; the UI shows disconnected until data flows again.
        setState((s) => (s.connected ? { ...s, connected: false } : s));
      };
    };

    const reopen = () => {
      es?.close();
      if (!closed) retry = setTimeout(open, 1000);
    };

    open();
    const watchdog = setInterval(() => {
      if (lastMsg.current && Date.now() - lastMsg.current > WATCHDOG_MS) {
        lastMsg.current = 0;
        setState((s) => ({ ...s, connected: false }));
        reopen();
      }
    }, 5_000);

    return () => {
      closed = true;
      clearInterval(watchdog);
      if (retry) clearTimeout(retry);
      es?.close();
    };
  }, []);

  const value = useMemo(() => ({ ...state, onUpdate }), [state, onUpdate]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useMarketStream = () => useContext(Ctx);
