"use client";

import { useEffect } from "react";
import { z } from "zod";
import { deskPlanStrategies, playbookStrategies, rulebookSchema, starterRulebook } from "@/lib/rulebook";
import { localStore } from "./use-local";

/** Strategies and their versions; null until first seeded on this device. */
export const rulebookStore = localStore("isobar.rulebook.v1", rulebookSchema.nullable(), null);
/** Which strategy the backtest page should open with. */
export const backtestPick = localStore(
  "isobar.backtest-pick.v1",
  z.object({ id: z.string(), v: z.number() }).nullable(),
  null,
);

/** Set once the playbook setups were offered on this device, so a deleted one stays deleted. */
const PLAYBOOK_KEY = "isobar.rulebook-playbook.v1";
/** The same for the desk plans. */
const PLANS_KEY = "isobar.rulebook-plans.v1";

/** The rulebook, seeded with the starter strategies the first time. */
export function useRulebook() {
  const [book, setBook, ready] = rulebookStore.use();
  useEffect(() => {
    if (!ready) return;
    if (book === null) {
      rulebookStore.set(starterRulebook(Date.now()));
      localStorage.setItem(PLAYBOOK_KEY, "1");
      localStorage.setItem(PLANS_KEY, "1");
      return;
    }
    // Rulebooks made before the desk plans existed get them once, after the playbook.
    if (!localStorage.getItem(PLANS_KEY)) {
      localStorage.setItem(PLANS_KEY, "1");
      const plans = deskPlanStrategies(Date.now()).filter((p) => !book.some((s) => s.id === p.id));
      if (plans.length) {
        const after = book.findLastIndex((s) => s.id.startsWith("playbook-")) + 1;
        rulebookStore.set((b) => [...(b ?? []).slice(0, after), ...plans, ...(b ?? []).slice(after)]);
      }
    }
    // Rulebooks made before the playbook setups existed get them once.
    if (localStorage.getItem(PLAYBOOK_KEY)) return;
    localStorage.setItem(PLAYBOOK_KEY, "1");
    const missing = playbookStrategies(Date.now()).filter((p) => !book.some((s) => s.id === p.id));
    if (missing.length) rulebookStore.set((b) => [...missing, ...(b ?? [])]);
  }, [ready, book]);
  return [book ?? [], setBook, ready && book !== null] as const;
}
