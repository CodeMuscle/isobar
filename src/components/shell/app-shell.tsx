"use client";

import { VersionWatch } from "./version-watch";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AssistantWidget } from "@/components/agent/assistant-widget";
import { TradeDetailHost } from "@/components/agent/trade-detail";
import { Logo } from "@/components/dashboard/logo";
import { ThemeMenu } from "@/components/shell/theme-menu";
import { ThemeSync } from "@/hooks/use-theme";
import { MarketStreamProvider } from "@/hooks/market-stream";
import { CalendarProvider } from "@/hooks/use-calendar";
import { NewsProvider } from "@/hooks/use-news";
import { sidebarStore } from "@/hooks/use-ui";
import { cn } from "@/lib/utils";
import { pinStore } from "@/hooks/use-insights";
import { NAV } from "./nav";
import { PageFinder, pageByHref } from "./page-finder";
import { PaperEngine } from "./paper-engine";
import { Mt5AutoImport, SyncEngine } from "./sync-engine";

const FIRST_HREF = NAV[0].items[0].href;

// Matches --breakpoint-nav (75rem): at and above it the sidebar is always shown.
const WIDE = "(min-width: 75rem)";
const subscribeWide = (cb: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const useWide = () =>
  useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(pathname);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const [ui, setUi] = sidebarStore.use();
  const [tip, setTip] = useState<{ label: string; top: number } | null>(null);
  const [pins] = pinStore.use();
  const pinned = pins.pins.map(pageByHref).filter((x) => x !== undefined);
  const groups = pinned.length ? [{ label: "Pinned", items: pinned }, ...NAV] : NAV;

  // Close the drawer after a navigation (adjusting state during render, not in an effect).
  if (open && openedAt !== pathname) {
    setOpen(false);
  }
  const drawer = !wide;
  const shown = !drawer || open;
  // Icon-only mode is for wide screens; phones and tablets keep the full drawer.
  const compact = !drawer && ui.sidebar === "compact";
  const showTip = (label: string, el: HTMLElement) => {
    if (!compact) return;
    const r = el.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2 });
  };

  useEffect(() => {
    if (!drawer || !open) return;
    firstLink.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuBtn.current?.focus();
      }
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [drawer, open]);

  const openMenu = () => {
    setOpenedAt(pathname);
    setOpen(true);
  };

  return (
    <MarketStreamProvider>
      <CalendarProvider>
        <NewsProvider>
          <ThemeSync />
          <VersionWatch />
          <PaperEngine />
          <SyncEngine />
          <Mt5AutoImport />
          <div className="flex min-h-dvh">
            <aside
              id="sidebar"
              aria-label="Pages"
              inert={!shown}
              className={cn(
                "bg-sidebar border-sidebar-border z-40 flex h-dvh flex-none flex-col border-r",
                compact ? "w-[76px]" : "w-64",
                "nav:sticky nav:top-0",
                "max-nav:fixed max-nav:inset-y-0 max-nav:left-0 max-nav:w-[min(288px,86vw)] max-nav:pt-[env(safe-area-inset-top)] max-nav:transition-transform max-nav:duration-200 motion-reduce:transition-none",
                !shown && "max-nav:-translate-x-full",
              )}
            >
              <div
                className={cn(
                  "flex flex-none items-center gap-3 pt-[18px] pb-3",
                  compact ? "flex-col px-2" : "px-[18px]",
                )}
              >
                <Logo className="size-[38px] flex-none" />
                {compact ? (
                  <span className="sr-only">Isobar</span>
                ) : (
                  <span className="text-[19px] leading-none font-semibold tracking-[-0.01em]">Isobar</span>
                )}
                {!drawer && <ThemeMenu className={compact ? undefined : "ml-auto"} align={compact ? "start" : "end"} />}
                <button
                  type="button"
                  className="hover:bg-accent nav:hidden ml-auto grid size-11 place-items-center rounded-lg"
                  aria-label="Close pages menu"
                  onClick={() => {
                    setOpen(false);
                    menuBtn.current?.focus();
                  }}
                >
                  <svg viewBox="0 0 24 24" className="size-5 stroke-current" strokeWidth="2" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              <div className={cn("flex-none pb-1", compact ? "px-2" : "px-2.5")}>
                <PageFinder compact={compact} />
              </div>
              <nav
                onScroll={() => setTip(null)}
                className={cn(
                  compact ? "px-2" : "px-2.5",
                  "min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--accent)_transparent] overflow-y-auto overscroll-contain pt-1 pb-[max(1.75rem,env(safe-area-inset-bottom))]",
                )}
              >
                {groups.map((g) => (
                  <div key={g.label} className="mt-4 first:mt-1">
                    {compact ? (
                      <div className="border-sidebar-border mx-3 mb-2 border-t" role="presentation" />
                    ) : (
                      <div className="text-muted-foreground mx-2.5 mb-1.5 text-xs font-medium">{g.label}</div>
                    )}
                    <ul className="m-0 list-none p-0" aria-label={compact ? g.label : undefined}>
                      {g.items.map((it) => {
                        const active = it.href === "/" ? pathname === "/" : pathname.startsWith(it.href);
                        return (
                          <li key={it.href}>
                            <Link
                              ref={it.href === FIRST_HREF && g.label !== "Pinned" ? firstLink : undefined}
                              href={it.href}
                              aria-current={active ? "page" : undefined}
                              onMouseEnter={(e) => showTip(it.label, e.currentTarget)}
                              onMouseLeave={() => setTip(null)}
                              onFocus={(e) => showTip(it.label, e.currentTarget)}
                              onBlur={() => setTip(null)}
                              className={cn(
                                "text-nav-foreground hover:bg-sidebar-hover hover:text-foreground flex min-h-11 items-center gap-3 rounded-lg py-[5px] text-sm transition-colors",
                                compact ? "justify-center px-0" : "px-2",
                                active && "bg-sidebar-active hover:bg-sidebar-active text-foreground font-medium",
                              )}
                            >
                              <span
                                className={cn(
                                  "grid size-8 flex-none place-items-center rounded-lg transition-colors",
                                  active
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-sidebar-icon text-muted-foreground",
                                )}
                              >
                                <svg
                                  viewBox="0 0 24 24"
                                  aria-hidden="true"
                                  className="size-[17px] fill-none stroke-current"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  {it.icon}
                                </svg>
                              </span>
                              <span className={compact ? "sr-only" : undefined}>{it.label}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </nav>
              {!drawer && (
                <div className={cn("border-sidebar-border flex flex-none border-t p-2", compact && "justify-center")}>
                  <button
                    type="button"
                    aria-pressed={compact}
                    aria-label={compact ? "Expand navigation" : "Collapse navigation to icons"}
                    title={compact ? "Expand navigation" : "Collapse navigation"}
                    onClick={() => {
                      setTip(null);
                      setUi((u) => ({ ...u, sidebar: compact ? "expanded" : "compact" }));
                    }}
                    className="text-muted-foreground hover:bg-sidebar-hover hover:text-foreground flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="size-[18px] flex-none fill-none stroke-current"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="3" y="4" width="18" height="16" rx="2" />
                      <path d="M9 4v16" />
                      <path d={compact ? "M13 10l2 2-2 2" : "M16 10l-2 2 2 2"} />
                    </svg>
                    {!compact && <span>Collapse</span>}
                  </button>
                </div>
              )}
            </aside>
            {compact && tip && (
              <div
                role="tooltip"
                className="bg-popover text-popover-foreground shadow-pop pointer-events-none fixed left-[84px] z-50 -translate-y-1/2 rounded-md border px-2.5 py-1.5 text-[13px] whitespace-nowrap"
                style={{ top: tip.top }}
              >
                {tip.label}
              </div>
            )}
            {drawer && open && (
              <div className="fixed inset-0 z-30 bg-black/50" aria-hidden="true" onClick={() => setOpen(false)} />
            )}

            <div className="@container min-w-0 flex-1">
              <div className="nav:hidden bg-sidebar/90 border-sidebar-border sticky top-0 z-20 flex items-center gap-3 border-b px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
                <button
                  ref={menuBtn}
                  type="button"
                  className="bg-sidebar border-sidebar-border hover:bg-sidebar-hover grid size-11 flex-none place-items-center rounded-lg border"
                  aria-label="Open pages menu"
                  aria-controls="sidebar"
                  aria-expanded={open}
                  onClick={openMenu}
                >
                  <svg viewBox="0 0 24 24" className="size-5 stroke-current" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 7h16M4 12h16M4 17h16" />
                  </svg>
                </button>
                <Link href="/" className="flex items-center gap-2.5">
                  <Logo className="size-8 flex-none" />
                  <span className="text-[17px] font-semibold">Isobar</span>
                </Link>
                {drawer && <ThemeMenu className="ml-auto" />}
              </div>
              {children}
            </div>
          </div>
          <AssistantWidget />
          <TradeDetailHost />
        </NewsProvider>
      </CalendarProvider>
    </MarketStreamProvider>
  );
}
