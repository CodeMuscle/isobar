"use client";

import { z } from "zod";
import { localStore } from "@/hooks/use-local";
import type { OverlayGroup } from "@/lib/chart-overlays";

/** Overlay groups turned off on the live charts, kept on this device and shared by every chart. */
export const overlayPrefs = localStore("isobar.chart-overlays.v1", z.object({ hidden: z.array(z.string()) }), {
  hidden: [],
});

export function useOverlays() {
  const [p, setP] = overlayPrefs.use();
  const hidden = new Set(p.hidden);
  const isOn = (g: OverlayGroup) => !hidden.has(g);
  const toggle = (g: OverlayGroup) =>
    setP((x) => ({ hidden: x.hidden.includes(g) ? x.hidden.filter((v) => v !== g) : [...x.hidden, g] }));
  const setAll = (groups: OverlayGroup[], on: boolean) =>
    setP((x) => ({
      hidden: on ? x.hidden.filter((v) => !groups.includes(v as OverlayGroup)) : [...new Set([...x.hidden, ...groups])],
    }));
  return { isOn, toggle, setAll };
}
