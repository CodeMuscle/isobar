import { Badge } from "@/components/ui/badge";
import { STATE_LABEL } from "@/lib/freshness";
import type { FeedState } from "@/lib/types";

const VARIANT: Record<FeedState, "up" | "down" | "amber" | "default" | "info"> = {
  live: "up",
  delayed: "amber",
  closed: "default",
  stale: "amber",
  connecting: "default",
  disconnected: "down",
  unconfigured: "down",
};

/** One chip per widget that says plainly whether its numbers are current. */
export function StatusChip({ state, label, className }: { state: FeedState; label?: string; className?: string }) {
  return (
    <Badge variant={VARIANT[state]} className={className} data-state={state}>
      {(state === "live" || state === "connecting") && (
        <span
          aria-hidden
          className={`size-1.5 rounded-full ${state === "live" ? "bg-up" : "bg-muted-foreground animate-pulse"}`}
        />
      )}
      {label ?? STATE_LABEL[state]}
    </Badge>
  );
}
