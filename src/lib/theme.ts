/** The device's theme choice: follow the system, or always dark or light. */
export type ThemePref = "system" | "dark" | "light";
export type Theme = "dark" | "light";
export const THEME_KEY = "isobar.theme.v1";
export const THEME_PREFS: ThemePref[] = ["system", "dark", "light"];

export const resolveTheme = (pref: ThemePref, systemDark: boolean): Theme =>
  pref === "system" ? (systemDark ? "dark" : "light") : pref;

/** Browser toolbar colour for each theme (the page background). */
export const THEME_COLOR: Record<Theme, string> = { dark: "#0e1013", light: "#f4f5f7" };

/**
 * Runs before the first paint, so the page never flashes the wrong theme: reads the saved choice
 * (JSON, as the local store writes it) and sets the class on <html>.
 */
export const THEME_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(THEME_KEY)})||"null");if(p!=="dark"&&p!=="light")p=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";var c=document.documentElement.classList;c.remove("dark","light");c.add(p);}catch(e){}})();`;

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
    text: "#8d939c",
    grid: "#1a1d22",
    gridAlt: "#1d2127",
    crosshair: "#8d939c",
    crosshairLabel: "#2a3039",
    separator: "#23272e",
    up: "#3ecf8e",
    down: "#f0626e",
    primary: "#6ea8fe",
    amber: "#e6b450",
    violet: "#c58af9",
    muted: "#8a9099",
    faint: "#5c636d",
    strong: "#3a4250",
    foreground: "#e7e9ec",
    onColor: "#0e1013",
  },
  light: {
    text: "#5c636d",
    grid: "#eef0f3",
    gridAlt: "#eceef2",
    crosshair: "#7b828c",
    crosshairLabel: "#3a414b",
    separator: "#e0e3e8",
    up: "#0f9a60",
    down: "#d63a48",
    primary: "#2f6fdc",
    amber: "#a86e06",
    violet: "#8b4fd6",
    muted: "#6b727c",
    faint: "#a0a7b1",
    strong: "#c3c9d1",
    foreground: "#15181d",
    onColor: "#ffffff",
  },
};
