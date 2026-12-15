"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The padded column every sidebar page sits in. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <main className={cn("mx-auto grid max-w-[1760px] gap-4 px-6 py-5 @max-[640px]:gap-3 @max-[640px]:p-3", className)}>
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
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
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
    <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
      <h1 className="m-0 flex flex-wrap items-baseline gap-x-2.5 text-[22px] leading-tight font-semibold tracking-[-0.01em] @max-[640px]:text-[19px]">
        {title}
        {subtitle && <span className="text-muted-foreground text-[13px] font-normal tracking-normal">{subtitle}</span>}
      </h1>
      {chip}
      <div className="ml-auto flex flex-wrap items-center gap-3 @max-[640px]:ml-0 @max-[640px]:w-full">
        {aside}
        <Link
          href="/"
          className="text-muted-foreground hover:text-foreground inline-flex min-h-9 items-center rounded-[9px] border px-3 text-[13px] whitespace-nowrap @max-[640px]:ml-auto"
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
    <section id={id} className={cn("bg-card min-w-0 rounded-xl border px-5 py-[18px] @max-[640px]:p-3.5", className)}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          {title && <h2 className="text-muted-foreground m-0 text-[13px] font-medium">{title}</h2>}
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
      className={cn("bg-card min-w-0 rounded-xl border px-5 py-4 @max-[640px]:p-3.5", className)}
    >
      <div className="text-muted-foreground text-[13px]">{label}</div>
      <div
        className={cn(
          "num mt-1 text-[22px] leading-tight font-medium break-words @max-[640px]:text-[19px]",
          tone === "up" && "text-up",
          tone === "down" && "text-down",
          tone === "amber" && "text-amber",
          tone === "blue" && "text-primary",
        )}
      >
        {value}
      </div>
      {sub && <div className="text-muted-foreground mt-1 text-xs">{sub}</div>}
    </div>
  );
}

export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-4 gap-3 @max-[1000px]:grid-cols-2 @max-[380px]:grid-cols-1", className)}>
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
      className={cn("bg-muted inline-flex max-w-full flex-wrap gap-0.5 rounded-[10px] p-[3px]", className)}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={cn(
            "text-muted-foreground hover:text-foreground min-h-8 rounded-[8px] px-3 text-[13px] whitespace-nowrap pointer-coarse:min-h-10",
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

export const th = "text-muted-foreground border-b px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap";
export const td = "border-b px-2.5 py-2.5 align-middle";

/** The notice every page that models trading shows: nothing reaches a broker. */
export function PaperNotice({ children }: { children?: ReactNode }) {
  return (
    <div className="border-amber/30 bg-amber/8 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-3 text-[13px]">
      <b className="text-amber text-xs font-semibold tracking-[0.08em]">PAPER ACCOUNT</b>
      <span className="text-muted-foreground">
        {children ??
          "Not connected to MT5, a broker or Telegram. Everything here runs on live prices in this browser, and no real order is placed."}
      </span>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground m-0 py-6 text-center text-sm">{children}</p>;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground m-0 mt-3 text-xs">{children}</p>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid content-start gap-1 text-[13px]">
      <span>{label}</span>
      {children}
      {hint && <span className="text-muted-foreground text-[11px]">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "num bg-background h-10 w-full rounded-[9px] border px-3 text-sm outline-none focus-visible:border-ring";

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
