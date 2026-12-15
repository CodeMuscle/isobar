"use client";

import { useEffect, useSyncExternalStore } from "react";
import { z } from "zod";
import { localStore } from "@/hooks/use-local";
import { CHART_COLORS, resolveTheme, THEME_COLOR, THEME_KEY, type Theme, type ThemePref } from "@/lib/theme";

/** Kept on this device only: each screen can follow its own system setting. */
export const themeStore = localStore(THEME_KEY, z.enum(["system", "dark", "light"]), "system" as ThemePref);

const LIGHT_QUERY = "(prefers-color-scheme: light)";
const subscribeSystem = (cb: () => void) => {
  const m = matchMedia(LIGHT_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const systemDark = () => !matchMedia(LIGHT_QUERY).matches;

/** The saved choice and the theme it resolves to now. The server renders dark. */
export function useTheme(): { pref: ThemePref; theme: Theme; setPref: (p: ThemePref) => void } {
  const [pref, setPref] = themeStore.use();
  const dark = useSyncExternalStore(subscribeSystem, systemDark, () => true);
  return { pref, theme: resolveTheme(pref, dark), setPref: (p) => setPref(p) };
}

/** Keeps <html>'s class and the browser toolbar colour in step with the theme. Mounted once, in the shell. */
export function ThemeSync() {
  const { theme } = useTheme();
  useEffect(() => {
    const c = document.documentElement.classList;
    c.remove(theme === "dark" ? "light" : "dark");
    c.add(theme);
    for (const m of document.querySelectorAll('meta[name="theme-color"]'))
      m.setAttribute("content", THEME_COLOR[theme]);
  }, [theme]);
  return null;
}

export const useChartColors = () => CHART_COLORS[useTheme().theme];
