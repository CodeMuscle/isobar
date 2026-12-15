"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { CalendarResponse } from "@/lib/types";

interface CalendarState {
  data: CalendarResponse | null;
  /** The browser could not reach this app's server on the last attempt. */
  unreachable: boolean;
  loading: boolean;
}

const POLL_MS = 60_000;

function useCalendarPoll(): CalendarState {
  const [state, setState] = useState<CalendarState>({
    data: null,
    unreachable: false,
    loading: true,
  });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/calendar", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as CalendarResponse;
        if (alive) setState({ data, unreachable: false, loading: false });
      } catch {
        if (alive) setState((s) => ({ ...s, unreachable: true, loading: false }));
      }
    };
    void load();
    const t = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return state;
}

const Ctx = createContext<CalendarState>({ data: null, unreachable: false, loading: true });

/** One calendar poll for the whole app; every page and the paper engine read it. */
export function CalendarProvider({ children }: { children: React.ReactNode }) {
  return <Ctx.Provider value={useCalendarPoll()}>{children}</Ctx.Provider>;
}

export const useCalendar = () => useContext(Ctx);
