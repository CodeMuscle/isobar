/**
 * The lines, zones and markers drawn over the live candle charts, grouped so each kind can be turned on
 * or off. A level's group is read from its label, so every strategy level lands in one without each
 * strategy having to tag it.
 */
export const OVERLAY_GROUPS = [
  { id: "session", label: "Session & day levels" },
  { id: "crt", label: "CRT range" },
  { id: "fvg", label: "Fair value gaps" },
  { id: "liquidity", label: "Liquidity & structure" },
  { id: "fib", label: "Fibonacci & equilibrium" },
  { id: "zones", label: "Supply & demand zones" },
  { id: "setup", label: "Entry, stop & target" },
  { id: "trades", label: "Trades" },
  { id: "other", label: "Other levels" },
] as const;
export type OverlayGroup = (typeof OVERLAY_GROUPS)[number]["id"];

/** Chip colours, matching the lines each group draws (CSS variables, so they follow the theme). */
export const GROUP_COLOR: Record<OverlayGroup, string> = {
  session: "var(--muted-foreground)",
  crt: "var(--primary)",
  fvg: "var(--up)",
  liquidity: "var(--amber)",
  fib: "var(--amber)",
  zones: "var(--down)",
  setup: "var(--primary)",
  trades: "var(--foreground)",
  other: "var(--muted-foreground)",
};

const RULES: [RegExp, OverlayGroup][] = [
  [/^(entry|stop|target)\b/i, "setup"],
  [/^crt\b/i, "crt"],
  [/\bfvg\b|fair value gap|order block|\bob\b/i, "fvg"],
  [/\b(supply|demand)\b|^4h .*(top|bottom)$/i, "zones"],
  [/\bote\b|fib|equilibrium/i, "fib"],
  [/equal (highs|lows)|\bbsl\b|\bssl\b|swept|\bmss\b|\bbos\b|choch|swing/i, "liquidity"],
  [/midnight|asian|opening range|vwap|^pd[hl]$|previous day|session|london|new york/i, "session"],
];

export function levelGroup(label: string): OverlayGroup {
  for (const [re, g] of RULES) if (re.test(label)) return g;
  return "other";
}

/** The groups present in a set of levels, in display order, with how many lines each has. */
export function groupsIn(labels: string[], extra: OverlayGroup[] = []) {
  const count = new Map<OverlayGroup, number>();
  for (const l of labels) count.set(levelGroup(l), (count.get(levelGroup(l)) ?? 0) + 1);
  for (const g of extra) count.set(g, count.get(g) ?? 0);
  return OVERLAY_GROUPS.filter((g) => count.has(g.id)).map((g) => ({ ...g, count: count.get(g.id)! }));
}
