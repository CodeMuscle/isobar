import type { ReactNode } from "react";

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Sidebar pages as first designed; NAV below is the order shown. */
const SIDEBAR: NavGroup[] = [
  {
    label: "Market",
    items: [
      {
        href: "/",
        label: "Gold overview",
        icon: (
          <>
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="M7.5 15l3-3.5 2.5 2 3.5-4.5" />
          </>
        ),
      },
      {
        href: "/gold-charts",
        label: "Gold charts",
        icon: (
          <>
            <path d="M7 4v16M12 6v14M17 3v15" />
            <rect x="5.5" y="8" width="3" height="6" rx=".5" />
            <rect x="10.5" y="10" width="3" height="5" rx=".5" />
            <rect x="15.5" y="6" width="3" height="7" rx=".5" />
          </>
        ),
      },
      {
        href: "/ai-brief",
        label: "AI market brief",
        icon: (
          <>
            <path d="M11 3l1.8 4.7 4.7 1.8-4.7 1.8L11 16l-1.8-4.7L4.5 9.5l4.7-1.8z" />
            <path d="M18 14.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z" />
          </>
        ),
      },
      {
        href: "/agent",
        label: "AI agent",
        icon: (
          <>
            <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0a2 2 0 0 1-2-2z" />
            <path d="M9 9.5h.01M12 9.5h.01M15 9.5h.01" />
          </>
        ),
      },
      {
        href: "/session-clock",
        label: "Gold session clock",
        icon: (
          <>
            <circle cx="12" cy="12" r="8" />
            <path d="M12 8v4l2.8 1.8" />
          </>
        ),
      },
      {
        href: "/economic-calendar",
        label: "Economic calendar",
        icon: (
          <>
            <rect x="4" y="6" width="16" height="14" rx="2" />
            <path d="M4 10.5h16M8.5 4v4M15.5 4v4M8 14h2M14 14h2M8 17h2" />
          </>
        ),
      },
      {
        href: "/fed-watch",
        label: "News & Fed watch",
        icon: (
          <>
            <rect x="4" y="5" width="12.5" height="14" rx="2" />
            <path d="M16.5 9H20v8a2 2 0 0 1-2 2h-1.5M7.5 9h5.5M7.5 12h5.5M7.5 15h3.5" />
          </>
        ),
      },
    ],
  },
  {
    label: "Insights",
    items: [
      {
        href: "/what-if",
        label: "Rulebook what-if",
        icon: (
          <>
            <path d="M5 4h10l4 4v12H5z" />
            <path d="M9 12h6M9 16h4M15 4v4h4" />
          </>
        ),
      },
      {
        href: "/signal-funnel",
        label: "Signal funnel",
        icon: <path d="M4 5h16l-6 7v6l-4 2v-8z" />,
      },
      {
        href: "/time-machine",
        label: "Time machine",
        icon: (
          <>
            <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" />
            <path d="M4 4v4.5h4.5M12 8v4l3 2" />
          </>
        ),
      },
      {
        href: "/market-weather",
        label: "Market weather",
        icon: (
          <>
            <path d="M7 18h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.6 1.5A3.3 3.3 0 0 0 7 18z" />
          </>
        ),
      },
      {
        href: "/strategy-overlap",
        label: "Strategy overlap",
        icon: (
          <>
            <circle cx="9" cy="12" r="5" />
            <circle cx="15" cy="12" r="5" />
          </>
        ),
      },
      {
        href: "/pnl",
        label: "P&L dashboard",
        icon: (
          <>
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <path d="M8 8h2v2H8zM14 8h2v2h-2zM8 14h2v2H8zM14 14h2v2h-2z" />
          </>
        ),
      },
      {
        href: "/strategy-edge",
        label: "Strategy edge",
        icon: (
          <>
            <path d="M4 19h16" />
            <path d="M7 15l4-5 3 3 5-7" />
          </>
        ),
      },
      {
        href: "/chart-desk",
        label: "Chart desk",
        icon: (
          <>
            <path d="M4 20h16M6 16V9M12 16V5M18 16v-5" />
            <path d="M3 12h18" strokeDasharray="2 2" />
          </>
        ),
      },
      {
        href: "/schedules",
        label: "Saved setups & schedules",
        icon: (
          <>
            <circle cx="12" cy="13" r="7" />
            <path d="M12 10v3l2 1.5M9 3h6" />
          </>
        ),
      },
    ],
  },
  {
    label: "Analysis",
    items: [
      {
        href: "/key-levels",
        label: "Gold key levels",
        icon: (
          <>
            <path d="M4 7h16M4 17h16" />
            <path d="M4 12h16" strokeDasharray="2.5 2.5" />
          </>
        ),
      },
      {
        href: "/zone-log",
        label: "Zone log",
        icon: (
          <>
            <rect x="4" y="9" width="16" height="6" rx="1.5" />
            <path d="M12 3v4M12 17v4" />
          </>
        ),
      },
      {
        href: "/market-structure",
        label: "Liquidity & market structure",
        icon: (
          <>
            <circle cx="12" cy="12" r="8" />
            <circle cx="12" cy="12" r="4.5" />
            <circle cx="12" cy="12" r="1.2" />
          </>
        ),
      },
      {
        href: "/signals",
        label: "Signals & setups",
        icon: <path d="M5 19v-2M9.5 19v-5M14 19v-8M18.5 19V5" />,
      },
      {
        href: "/usd-dxy",
        label: "USD strength & DXY",
        icon: <path d="M12 3.5v17M16 8c0-1.7-1.8-3-4-3s-4 1.3-4 3 1.8 2.6 4 3 4 1.3 4 3-1.8 3-4 3-4-1.3-4-3" />,
      },
      {
        href: "/correlations",
        label: "Correlations",
        icon: (
          <>
            <circle cx="7" cy="7" r="2.5" />
            <circle cx="17" cy="17" r="2.5" />
            <path d="M9.5 7H14a3 3 0 0 1 3 3v4.5M7 9.5V14a3 3 0 0 0 3 3h4.5" />
          </>
        ),
      },
      {
        href: "/volatility",
        label: "Volatility monitor",
        icon: (
          <>
            <path d="M4.5 17a8 8 0 1 1 15 0" />
            <path d="M12 14l3.5-4.5" />
            <circle cx="12" cy="14.5" r="1" />
          </>
        ),
      },
    ],
  },
  {
    label: "Trading & automation",
    items: [
      {
        href: "/algo-bot",
        label: "Algo bot monitor",
        icon: (
          <>
            <rect x="5" y="8" width="14" height="11" rx="3" />
            <path d="M12 4.5V8M9.5 13.5h.01M14.5 13.5h.01M3 13v2M21 13v2" />
          </>
        ),
      },
      {
        href: "/positions",
        label: "Open positions",
        icon: (
          <>
            <rect x="4" y="8" width="16" height="11" rx="2" />
            <path d="M9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8M4 13h16" />
          </>
        ),
      },
      {
        href: "/risk-sizing",
        label: "Risk & position sizing",
        icon: (
          <>
            <rect x="6" y="4" width="12" height="16" rx="2" />
            <path d="M9 8h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01" />
          </>
        ),
      },
      {
        href: "/risk-guard",
        label: "Risk guard / kill switch",
        icon: (
          <>
            <path d="M12 3.5l7 3v5c0 4.5-3 7.5-7 9.5-4-2-7-5-7-9.5v-5z" />
            <path d="M12 9v4M12 16h.01" />
          </>
        ),
      },
      {
        href: "/alerts",
        label: "Alert center",
        icon: (
          <>
            <path d="M6.5 16v-5a5.5 5.5 0 0 1 11 0v5l1.5 2h-14z" />
            <path d="M10 20.5a2 2 0 0 0 4 0" />
          </>
        ),
      },
      {
        href: "/execution",
        label: "Execution monitor",
        icon: <path d="M4 7l1.5 1.5L8 6M4 13l1.5 1.5L8 12M11 7h9M11 13h9M11 18h9" />,
      },
    ],
  },
  {
    label: "Performance",
    items: [
      {
        href: "/strategy-analytics",
        label: "Strategy analytics",
        icon: (
          <>
            <path d="M4 17l5-5 4 3 7-8" />
            <path d="M15 7h5v5" />
          </>
        ),
      },
      {
        href: "/session-performance",
        label: "Performance by session",
        icon: (
          <>
            <circle cx="12" cy="12" r="8" />
            <path d="M12 6.5V12h4.5" />
          </>
        ),
      },
      {
        href: "/backtest",
        label: "Backtest & replay",
        icon: (
          <>
            <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
            <path d="M4.5 4.5v3.5H8M12 8.5V12l2.5 1.5" />
          </>
        ),
      },
      {
        href: "/rulebook",
        label: "Strategy rulebook",
        icon: (
          <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" />
        ),
      },
      {
        href: "/journal",
        label: "Trade journal",
        icon: (
          <>
            <path d="M6 4h9l3 3v13H6z" />
            <path d="M9 10h6M9 13.5h6M9 17h3" />
          </>
        ),
      },
      {
        href: "/discipline",
        label: "Discipline",
        icon: (
          <>
            <path d="M12 3.5l7 2.8v5.2c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6.3z" />
            <path d="M8.8 12.2l2.2 2.2 4.2-4.4" />
          </>
        ),
      },
      {
        href: "/weekly-review",
        label: "Weekly review",
        icon: (
          <>
            <rect x="4" y="5" width="16" height="15" rx="2" />
            <path d="M4 9.5h16M8.5 3v4M15.5 3v4" />
            <path d="M8 13.5h8M8 16.5h5" />
          </>
        ),
      },
    ],
  },
  {
    label: "Reports",
    items: [
      {
        href: "/strategy-report",
        label: "Strategy report",
        icon: (
          <>
            <rect x="4" y="5" width="16" height="15" rx="2" />
            <path d="M4 9.5h16M8.5 3v4M15.5 3v4" />
            <path d="M7.5 16.5l2.5-2.5 2 1.5 4-4" />
          </>
        ),
      },
      {
        href: "/strategy-review",
        label: "Strategy review",
        icon: (
          <>
            <path d="M5 19V9M10 19V5M15 19v-7M20 19v-4" />
            <path d="M3.5 19.5h17" />
          </>
        ),
      },
      {
        href: "/report",
        label: "Strategy & build report",
        icon: (
          <>
            <path d="M4 17l5-5 4 3 7-8" />
            <path d="M4 4v16h16" />
          </>
        ),
      },
    ],
  },
  {
    label: "Setup",
    items: [
      {
        href: "/settings",
        label: "Sync & connections",
        icon: (
          <>
            <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5" />
            <path d="M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5" />
            <path d="M4 20v-4.5h4.5" />
          </>
        ),
      },
      {
        href: "/config",
        label: "Keys & config",
        icon: (
          <>
            <circle cx="8" cy="15" r="4" />
            <path d="M11 12l8-8M16 7l2 2M14 9l2 2" />
          </>
        ),
      },
    ],
  },
];

/** Moves Market weather and the P&L dashboard into Market, and Insights to just below Analysis. */
function arrange(groups: NavGroup[]): NavGroup[] {
  const moved = ["/market-weather", "/pnl"];
  const all = groups.flatMap((g) => g.items);
  const out = groups.map((g) => ({ ...g, items: g.items.filter((i) => !moved.includes(i.href)) }));
  out.find((g) => g.label === "Market")!.items.push(...moved.map((h) => all.find((i) => i.href === h)!));
  const insights = out.splice(
    out.findIndex((g) => g.label === "Insights"),
    1,
  )[0];
  out.splice(out.findIndex((g) => g.label === "Trading & automation") + 1, 0, insights);
  return out;
}

/** Sidebar pages, by section. */
export const NAV: NavGroup[] = arrange(SIDEBAR);

export const NAV_ITEMS = NAV.flatMap((g) => g.items);
