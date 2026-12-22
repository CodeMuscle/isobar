"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { pinStore } from "@/hooks/use-insights";
import { cn } from "@/lib/utils";
import { NAV } from "./nav";

const ALL = NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));
export const pageByHref = (href: string) => ALL.find((i) => i.href === href);

/** Finds a page by name (Ctrl/Cmd+K, or the button) and pins favourites to the top of the sidebar. */
export function PageFinder({ compact }: { compact: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [pins, setPins] = pinStore.use();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = t
      ? ALL.filter((i) => `${i.label} ${i.group} ${i.href}`.toLowerCase().includes(t)).sort(
          (a, b) => Number(!a.label.toLowerCase().startsWith(t)) - Number(!b.label.toLowerCase().startsWith(t)),
        )
      : [...ALL].sort((a, b) => Number(!pins.pins.includes(a.href)) - Number(!pins.pins.includes(b.href)));
    return list;
  }, [q, pins.pins]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    setQ("");
    setSel(0);
    opener.current?.focus();
  };
  const go = (href: string) => {
    close();
    router.push(href);
  };
  const togglePin = (href: string) =>
    setPins((p) => ({ pins: p.pins.includes(href) ? p.pins.filter((x) => x !== href) : [...p.pins, href] }));

  return (
    <>
      <button
        ref={opener}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Find a page"
        title="Find a page (Ctrl K)"
        className={cn(
          "text-muted-foreground hover:bg-sidebar-hover hover:text-foreground border-sidebar-border flex min-h-11 w-full items-center gap-3 rounded-lg border text-sm transition-colors",
          compact ? "justify-center px-0" : "px-3",
        )}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-[17px] flex-none fill-none stroke-current"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <circle cx="11" cy="11" r="6" />
          <path d="M20 20l-4.5-4.5" />
        </svg>
        {!compact && (
          <>
            <span className="flex-1 text-left">Find a page</span>
            <kbd className="bg-muted rounded px-1.5 py-0.5 text-[11px]">Ctrl K</kbd>
          </>
        )}
      </button>
      {open && (
        <div
          className="fixed inset-0 z-[60] grid place-items-start justify-center bg-black/50 px-3 pt-[12vh]"
          onClick={close}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Find a page"
            className="bg-popover text-popover-foreground shadow-pop w-[min(560px,100%)] overflow-hidden rounded-2xl border"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(results.length - 1, s + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === "Enter" && results[sel]) go(results[sel].href);
            }}
          >
            <div className="flex items-center gap-2 border-b px-3">
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="text-muted-foreground size-[18px] flex-none fill-none stroke-current"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <circle cx="11" cy="11" r="6" />
                <path d="M20 20l-4.5-4.5" />
              </svg>
              <input
                ref={input}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setSel(0);
                }}
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={results[sel] ? `${listId}-${sel}` : undefined}
                aria-label="Page name"
                placeholder="Type a page name…"
                className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none"
              />
              <button type="button" onClick={close} className="hover:bg-accent min-h-9 rounded-md px-2 text-xs">
                Esc
              </button>
            </div>
            <ul
              id={listId}
              role="listbox"
              aria-label="Pages"
              className="m-0 max-h-[55vh] list-none overflow-y-auto p-1.5"
            >
              {results.length === 0 && (
                <li className="text-muted-foreground px-3 py-6 text-center text-sm">No page by that name.</li>
              )}
              {results.map((r, i) => {
                const pinned = pins.pins.includes(r.href);
                return (
                  <li
                    key={r.href}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === sel}
                    className={cn("flex items-center gap-1 rounded-lg", i === sel && "bg-accent")}
                    onMouseMove={() => setSel(i)}
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => go(r.href)}
                      className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-2.5 text-left text-sm"
                    >
                      <span className="bg-sidebar-icon text-muted-foreground grid size-8 flex-none place-items-center rounded-lg">
                        <svg
                          viewBox="0 0 24 24"
                          aria-hidden="true"
                          className="size-[16px] fill-none stroke-current"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          {r.icon}
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1 truncate">{r.label}</span>
                      <span className="text-muted-foreground truncate text-xs">{r.group}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePin(r.href)}
                      aria-pressed={pinned}
                      aria-label={pinned ? `Unpin ${r.label}` : `Pin ${r.label}`}
                      className={cn(
                        "hover:bg-background grid size-10 flex-none place-items-center rounded-md",
                        pinned ? "text-amber" : "text-muted-foreground",
                      )}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                        className={cn("size-4 stroke-current", pinned ? "fill-current" : "fill-none")}
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                      >
                        <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" />
                      </svg>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="text-muted-foreground border-t px-3 py-2 text-xs">
              ↑ ↓ to move · Enter to open · star to pin to the sidebar
            </div>
          </div>
        </div>
      )}
    </>
  );
}
