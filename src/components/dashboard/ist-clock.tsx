"use client";

import { useNow } from "@/hooks/use-now";
import { formatIstDay, formatIstTime } from "@/lib/time";

export function IstClock() {
  const now = useNow();
  return (
    <div className="px-2 text-center max-[1180px]:text-right">
      <b
        className="num block text-[28px] leading-[1.1] font-medium whitespace-nowrap max-sm:text-xl"
        suppressHydrationWarning
      >
        {now ? formatIstTime(now, true) : "--:--:--"}
      </b>
      <span className="text-muted-foreground text-xs">{now ? `${formatIstDay(now)} · IST` : "IST"}</span>
    </div>
  );
}
