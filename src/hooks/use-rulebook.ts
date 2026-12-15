"use client";

import { useEffect } from "react";
import { z } from "zod";
import { rulebookSchema, starterRulebook } from "@/lib/rulebook";
import { localStore } from "./use-local";

/** Strategies and their versions; null until first seeded on this device. */
export const rulebookStore = localStore("isobar.rulebook.v1", rulebookSchema.nullable(), null);
/** Which strategy the backtest page should open with. */
export const backtestPick = localStore(
  "isobar.backtest-pick.v1",
  z.object({ id: z.string(), v: z.number() }).nullable(),
  null,
);

/** The rulebook, seeded with the starter strategies the first time. */
export function useRulebook() {
  const [book, setBook, ready] = rulebookStore.use();
  useEffect(() => {
    if (ready && book === null) rulebookStore.set(starterRulebook(Date.now()));
  }, [ready, book]);
  return [book ?? [], setBook, ready && book !== null] as const;
}
