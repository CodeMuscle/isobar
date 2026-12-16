"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The padded column every sidebar page sits in. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <main
      className={cn(
        "enter mx-auto grid max-w-[1760px] gap-6 px-8 py-7 @max-[1100px]:px-6 @max-[640px]:gap-4 @max-[640px]:px-4 @max-[640px]:py-5",
        className,
      )}
    >
      {children}
    </main>
  );
}

type Tone = "up" | "down" | "amber" | "blue" | "muted";
const TONE: Record<Tone, string> = {
  up: "bg-up/12 text-up",
  down: "bg-down/12 text-down",
  amber: "bg-amber/12 text-amber",
  blue: "bg-primary/15 text-primary",
  muted: "bg-muted text-muted-foreground",
};

export function Chip({
  tone = "muted",
  children,
  className,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex max-w-full items-center gap-1 truncate rounded-lg px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        TONE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Title row: page name, subtitle, a status chip, optional live price, and the way back to the overview. */
export function PageHeader({
  title,
  subtitle,
  chip,
  aside,
}: {
  title: string;
  subtitle?: ReactNode;
  chip?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-1">
      <h1 className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[26px] leading-tight font-semibold tracking-[-0.015em] @max-[640px]:text-[21px]">
        {title}
        {subtitle && <span className="text-muted-foreground text-sm font-normal tracking-normal">{subtitle}</span>}
      </h1>
      {chip}
      <div className="ml-auto flex flex-wrap items-center gap-3 @max-[640px]:ml-0 @max-[640px]:w-full">
        {aside}
        <Link
          href="/"
          className="text-muted-foreground hover:text-foreground bg-card shadow-card inline-flex min-h-10 items-center rounded-lg border px-3.5 text-sm whitespace-nowrap @max-[640px]:ml-auto"
        >
          ‹ Gold overview
        </Link>
      </div>
    </header>
  );
}

export function Panel({
  title,
  right,
  children,
  className,
  id,
}: {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={cn("bg-card shadow-card min-w-0 rounded-xl border px-6 py-5 @max-[640px]:p-4", className)}
    >
      {(title || right) && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          {title && <h2 className="text-soft-foreground m-0 text-sm font-medium">{title}</h2>}
          {right && <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A headline figure card: label, big value, a line of context. */
export function Stat({
  label,
  value,
  sub,
  tone,
  className,
  testId,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "up" | "down" | "amber" | "blue";
  className?: string;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cn("bg-card shadow-card min-w-0 rounded-xl border px-6 py-5 @max-[640px]:p-4", className)}
    >
      <div className="text-muted-foreground text-[13px] leading-snug">{label}</div>
      <div
        className={cn(
          "num mt-2 text-[26px] leading-tight font-medium break-words @max-[640px]:text-[21px]",
          tone === "up" && "text-up",
          tone === "down" && "text-down",
          tone === "amber" && "text-amber",
          tone === "blue" && "text-primary",
        )}
      >
        {value}
      </div>
      {sub && <div className="text-muted-foreground mt-2 text-[13px] leading-snug">{sub}</div>}
    </div>
  );
}

export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-4 gap-6 @max-[1000px]:grid-cols-2 @max-[380px]:grid-cols-1", className)}>
      {children}
    </div>
  );
}

/** Segmented control. Buttons are 36px tall (40px on touch screens). */
export function Seg<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: readonly { id: T; label: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("bg-muted inline-flex max-w-full flex-wrap gap-0.5 rounded-lg p-[3px]", className)}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={cn(
            "text-muted-foreground hover:text-foreground min-h-8 rounded-lg px-3 text-[13px] whitespace-nowrap pointer-coarse:min-h-10",
            o.id === value && "bg-accent text-foreground font-medium",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Wide tables scroll sideways inside their card on small screens instead of stretching the page. */
export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("-mx-1 [scrollbar-width:thin] overflow-x-auto overscroll-x-contain px-1", className)}>
      {children}
    </div>
  );
}

export const th = "text-muted-foreground border-b px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap";
export const td = "border-b px-3 py-3 align-middle";

/** The notice every page that models trading shows: nothing reaches a broker. */
export function PaperNotice({ children }: { children?: ReactNode }) {
  return (
    <div className="border-amber/30 bg-amber/8 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-5 py-3.5 text-sm">
      <b className="text-amber text-xs font-semibold">Paper account</b>
      <span className="text-muted-foreground">
        {children ??
          "Simulated trades on live prices. Isobar never sends orders to MT5 or a broker; the MT5 bridge only reads your account."}
      </span>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground m-0 py-8 text-center text-sm text-balance">{children}</p>;
}

/** A shimmering placeholder block. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn("skeleton block h-3", className)} />;
}

const WIDTHS = ["w-full", "w-4/5", "w-11/12", "w-3/5", "w-5/6", "w-2/3"];

/** Loading: shimmering lines in the shape of what is coming, with the reason in words for screen readers and below. */
export function Loading({ label, rows = 3, className }: { label: string; rows?: number; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={cn("grid gap-2.5 py-3", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={WIDTHS[i % WIDTHS.length]} />
      ))}
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}

/** A failed load: what went wrong, in plain words, and that it will retry or how to. */
export function ErrorNote({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div
      role="alert"
      className="border-down/30 bg-down/8 my-2 flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border px-3.5 py-3 text-[13px]"
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="text-down mt-0.5 size-4 flex-none fill-none stroke-current"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.01" />
      </svg>
      <span className="min-w-0 flex-1 basis-48 text-pretty">{children}</span>
      {action}
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground m-0 mt-4 text-[13px] leading-relaxed">{children}</p>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid content-start gap-1.5 text-sm">
      <span>{label}</span>
      {children}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "num bg-background h-10 w-full rounded-lg border px-3 text-sm outline-none focus-visible:border-ring";

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
}) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[13px]">
      <input
        type="checkbox"
        className="accent-primary size-4"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
