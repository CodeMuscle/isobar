"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTheme } from "@/hooks/use-theme";
import type { ThemePref } from "@/lib/theme";
import { cn } from "@/lib/utils";

const ICON: Record<ThemePref, React.ReactNode> = {
  system: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
};

const OPTIONS: { id: ThemePref; label: string }[] = [
  { id: "system", label: "System" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

function Icon({ pref, className }: { pref: ThemePref; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("fill-none stroke-current", className)}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICON[pref]}
    </svg>
  );
}

/** A compact theme picker for the navbar: one icon button that opens System, Dark and Light. */
export function ThemeMenu({ className, align = "end" }: { className?: string; align?: "start" | "end" }) {
  const { pref, setPref } = useTheme();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const current = OPTIONS.find((o) => o.id === pref) ?? OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    items.current[OPTIONS.findIndex((o) => o.id === pref)]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
    // Focus the checked item only when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    const at = items.current.findIndex((el) => el === document.activeElement);
    const go = (i: number) => items.current[(i + OPTIONS.length) % OPTIONS.length]?.focus();
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(OPTIONS.length - 1);
    else if (e.key === "Tab") setOpen(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  const pick = (id: ThemePref) => {
    setPref(id);
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div ref={root} className={cn("relative flex-none", className)}>
      <button
        ref={button}
        type="button"
        aria-label={`Theme: ${current.label}`}
        title={`Theme: ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="bg-sidebar border-sidebar-border hover:bg-sidebar-hover text-nav-foreground hover:text-foreground grid size-10 place-items-center rounded-lg border pointer-coarse:size-11"
      >
        <Icon pref={pref} className="size-[18px]" />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Theme"
          onKeyDown={onMenuKey}
          className={cn(
            "bg-popover shadow-pop absolute top-[calc(100%+6px)] z-50 grid w-40 gap-0.5 rounded-xl border p-1",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {OPTIONS.map((o, i) => (
            <button
              key={o.id}
              ref={(el) => {
                items.current[i] = el;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={o.id === pref}
              tabIndex={-1}
              onClick={() => pick(o.id)}
              className={cn(
                "text-nav-foreground hover:bg-muted focus-visible:bg-muted flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] outline-none pointer-coarse:min-h-11",
                o.id === pref && "text-foreground font-medium",
              )}
            >
              <Icon pref={o.id} className="size-4 flex-none" />
              <span className="flex-1">{o.label}</span>
              {o.id === pref && (
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="text-primary size-4 fill-none stroke-current"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
