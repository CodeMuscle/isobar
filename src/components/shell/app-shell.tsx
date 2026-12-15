"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Logo } from "@/components/dashboard/logo";
import { ThemeMenu } from "@/components/shell/theme-menu";
import { ThemeSync } from "@/hooks/use-theme";
import { MarketStreamProvider } from "@/hooks/market-stream";
import { CalendarProvider } from "@/hooks/use-calendar";
import { NewsProvider } from "@/hooks/use-news";
import { cn } from "@/lib/utils";
import { NAV } from "./nav";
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

  // Close the drawer after a navigation (adjusting state during render, not in an effect).
  if (open && openedAt !== pathname) {
    setOpen(false);
  }
  const drawer = !wide;
  const shown = !drawer || open;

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
          <PaperEngine />
          <SyncEngine />
          <Mt5AutoImport />
          <div className="flex min-h-dvh">
            <aside
              id="sidebar"
              aria-label="Pages"
              inert={!shown}
              className={cn(
                "bg-sidebar border-sidebar-border z-40 flex h-dvh w-64 flex-none flex-col border-r",
                "nav:sticky nav:top-0",
                "max-nav:fixed max-nav:inset-y-0 max-nav:left-0 max-nav:w-[min(288px,86vw)] max-nav:pt-[env(safe-area-inset-top)] max-nav:transition-transform max-nav:duration-200 motion-reduce:transition-none",
                !shown && "max-nav:-translate-x-full",
              )}
            >
              <div className="flex flex-none items-center gap-3 px-[18px] pt-[18px] pb-3">
                <Logo className="size-[38px] flex-none" />
                <span className="text-[19px] leading-none font-semibold tracking-[-0.01em]">Isobar</span>
                {!drawer && <ThemeMenu className="ml-auto" />}
                <button
                  type="button"
                  className="hover:bg-accent nav:hidden ml-auto grid size-11 place-items-center rounded-[10px]"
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
              <nav className="min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--accent)_transparent] overflow-y-auto overscroll-contain px-2.5 pt-1 pb-[max(1.75rem,env(safe-area-inset-bottom))]">
                {NAV.map((g) => (
                  <div key={g.label} className="mt-4 first:mt-1">
                    <div className="text-muted-foreground mx-2.5 mb-1.5 text-[11px] font-semibold tracking-[0.06em] uppercase">
                      {g.label}
                    </div>
                    <ul className="m-0 list-none p-0">
                      {g.items.map((it) => {
                        const active = it.href === "/" ? pathname === "/" : pathname.startsWith(it.href);
                        return (
                          <li key={it.href}>
                            <Link
                              ref={it.href === FIRST_HREF ? firstLink : undefined}
                              href={it.href}
                              aria-current={active ? "page" : undefined}
                              className={cn(
                                "text-nav-foreground hover:bg-sidebar-hover hover:text-foreground flex min-h-11 items-center gap-3 rounded-[10px] px-2 py-[5px] text-sm transition-colors",
                                active && "bg-sidebar-active hover:bg-sidebar-active text-foreground font-medium",
                              )}
                            >
                              <span
                                className={cn(
                                  "grid size-8 flex-none place-items-center rounded-[9px] transition-colors",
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
                              <span>{it.label}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </nav>
            </aside>
            {drawer && open && (
              <div className="fixed inset-0 z-30 bg-black/50" aria-hidden="true" onClick={() => setOpen(false)} />
            )}

            <div className="@container min-w-0 flex-1">
              <div className="nav:hidden bg-sidebar/90 border-sidebar-border sticky top-0 z-20 flex items-center gap-3 border-b px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
                <button
                  ref={menuBtn}
                  type="button"
                  className="bg-sidebar border-sidebar-border hover:bg-sidebar-hover grid size-11 flex-none place-items-center rounded-[10px] border"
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
        </NewsProvider>
      </CalendarProvider>
    </MarketStreamProvider>
  );
}
