"use client";

import { cn } from "@/lib/utils";

export interface ToggleItem {
  id: string;
  label: string;
  on: boolean;
  /** How many lines or marks the item draws right now; 0 shows it dimmed. */
  count?: number;
  color?: string;
}

/** A row of on/off chips for what a chart draws, with Show all and Hide all. */
export function OverlayToggles({
  items,
  onToggle,
  onAll,
  label = "Chart lines and zones",
  className,
}: {
  items: ToggleItem[];
  onToggle: (id: string) => void;
  onAll: (on: boolean) => void;
  label?: string;
  className?: string;
}) {
  if (!items.length) return null;
  const allOn = items.every((i) => i.on);
  const allOff = items.every((i) => !i.on);
  const chip =
    "text-muted-foreground inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs pointer-coarse:min-h-9";
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)} role="group" aria-label={label}>
      {items.map((d) => (
        <button
          key={d.id}
          type="button"
          aria-pressed={d.on}
          onClick={() => onToggle(d.id)}
          className={cn(chip, d.on && "text-foreground border-strong-border bg-muted", d.count === 0 && "opacity-60")}
        >
          <i
            className="size-2 rounded-full"
            style={{ background: d.on ? (d.color ?? "var(--primary)") : "var(--strong-border)" }}
          />
          {d.label}
          {d.count !== undefined && d.count > 0 && <span className="num text-muted-foreground">{d.count}</span>}
        </button>
      ))}
      <button type="button" disabled={allOn} onClick={() => onAll(true)} className={cn(chip, "disabled:opacity-40")}>
        Show all
      </button>
      <button type="button" disabled={allOff} onClick={() => onAll(false)} className={cn(chip, "disabled:opacity-40")}>
        Hide all
      </button>
    </div>
  );
}
