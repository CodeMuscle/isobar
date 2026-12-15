"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { NewsResponse } from "@/lib/types";

export interface NewsState {
  data: NewsResponse | null;
  unreachable: boolean;
}

const POLL_MS = 30_000;

function useNewsPoll(): NewsState {
  const [state, setState] = useState<NewsState>({ data: null, unreachable: false });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/news", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as NewsResponse;
        if (alive) setState({ data, unreachable: false });
      } catch {
        if (alive) setState((s) => ({ ...s, unreachable: true }));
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

const Ctx = createContext<NewsState>({ data: null, unreachable: false });

/** One news poll for the whole app. */
export function NewsProvider({ children }: { children: React.ReactNode }) {
  return <Ctx.Provider value={useNewsPoll()}>{children}</Ctx.Provider>;
}

export const useNews = () => useContext(Ctx);
