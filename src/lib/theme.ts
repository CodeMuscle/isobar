/** The device's theme choice: follow the system, or always dark or light. */
export type ThemePref = "system" | "dark" | "light";
export type Theme = "dark" | "light";
export const THEME_KEY = "isobar.theme.v1";
export const THEME_PREFS: ThemePref[] = ["system", "dark", "light"];

export const resolveTheme = (pref: ThemePref, systemDark: boolean): Theme =>
  pref === "system" ? (systemDark ? "dark" : "light") : pref;

/** Browser toolbar colour for each theme (the page background). */
export const THEME_COLOR: Record<Theme, string> = { dark: "#0e0f12", light: "#e9e8e3" };

/** A first visit, or a device with no saved choice, gets the dark theme. */
export const DEFAULT_THEME_PREF: ThemePref = "dark";

/**
 * Runs before the first paint, so the page never flashes the wrong theme: reads the saved choice
 * (JSON, as the local store writes it) and sets the class on <html>. No saved choice means dark;
 * System follows the device.
 */
export const THEME_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(THEME_KEY)})||"null");if(p==="system")p=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";else if(p!=="light")p="dark";var c=document.documentElement.classList;c.remove("dark","light");c.add(p);}catch(e){}})();`;

/** Colours the canvas charts draw with; CSS variables can't reach a canvas, so each theme has its own. */
export interface ChartColors {
  text: string;
  grid: string;
  gridAlt: string;
  crosshair: string;
  crosshairLabel: string;
  separator: string;
  up: string;
  down: string;
  primary: string;
  amber: string;
  violet: string;
  muted: string;
  faint: string;
  strong: string;
  foreground: string;
  /** Text on a coloured axis label. */
  onColor: string;
}
export const CHART_COLORS: Record<Theme, ChartColors> = {
  dark: {
    text: "#8f8d88",
    grid: "#1f2125",
    gridAlt: "#222428",
    crosshair: "#8f8d88",
    crosshairLabel: "#2f3237",
    separator: "#2c2f35",
    up: "#3ecf8e",
    down: "#f0626e",
    primary: "#3ea6ff",
    amber: "#e6b450",
    violet: "#c58af9",
    muted: "#918f8a",
    faint: "#5f5e5b",
    strong: "#3d4047",
    foreground: "#e4e2dc",
    onColor: "#08121c",
  },
  light: {
    text: "#5e605f",
    grid: "#ebeae5",
    gridAlt: "#e8e7e2",
    crosshair: "#7a7b78",
    crosshairLabel: "#34373c",
    separator: "#d6d5cf",
    up: "#0f9a60",
    down: "#d63a48",
    primary: "#0b72d1",
    amber: "#a86e06",
    violet: "#8b4fd6",
    muted: "#6a6c6a",
    faint: "#a3a29c",
    strong: "#b8b7b1",
    foreground: "#1d2024",
    onColor: "#ffffff",
  },
};

/** The figures font for chart canvases, which cannot read CSS variables: DM Mono digits over the resolved Mona Sans. */
export function chartFont(): string {
  const fallback = "ui-sans-serif, system-ui, sans-serif";
  if (typeof document === "undefined") return `"Isobar Figures", ${fallback}`;
  const mona = getComputedStyle(document.documentElement).getPropertyValue("--font-mona").trim();
  return `"Isobar Figures", ${mona ? `${mona}, ` : ""}${fallback}`;
}
