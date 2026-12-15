"use client";

import { Seg } from "@/components/shell/page";
import { useTheme } from "@/hooks/use-theme";
import type { ThemePref } from "@/lib/theme";

const OPTIONS: { id: ThemePref; label: string }[] = [
  { id: "system", label: "System" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

/** System, Dark or Light, kept on this device. */
export function ThemeSwitch({ className }: { className?: string }) {
  const { pref, setPref } = useTheme();
  return <Seg label="Theme" value={pref} options={OPTIONS} onChange={setPref} className={className} />;
}
