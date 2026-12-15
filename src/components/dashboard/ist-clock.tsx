"use client";

import { useNow } from "@/hooks/use-now";
import { formatIstDay, formatIstTime } from "@/lib/time";

export function IstClock() {
  const now = useNow();
  return (
    <div className="px-2 @max-[960px]:flex @max-[960px]:items-baseline @max-[960px]:gap-2.5 @max-[960px]:px-0.5">
      <b
        className="num block text-[28px] leading-[1.1] font-medium whitespace-nowrap @max-[960px]:text-[22px]"
        suppressHydrationWarning
      >
        {now ? formatIstTime(now, true) : "--:--:--"}
      </b>
      <span className="text-muted-foreground text-xs">{now ? `${formatIstDay(now)} · IST` : "IST"}</span>
    </div>
  );
}
