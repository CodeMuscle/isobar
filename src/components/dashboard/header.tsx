import { INSTRUMENTS } from "@/lib/instruments";
import { IstClock } from "./ist-clock";
import { Logo } from "./logo";
import { TickerCard } from "./ticker-card";

export function Header() {
  return (
    <header className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-6 pt-0.5 pb-1 max-[1180px]:grid-cols-[auto_1fr]">
      <div className="flex items-center gap-3">
        <Logo className="size-[38px] flex-none" />
        <div className="text-[22px] leading-none font-semibold tracking-[-0.01em] max-sm:text-[19px]">
          Market Weather
        </div>
      </div>
      <IstClock />
      <div className="grid grid-cols-4 gap-2.5 max-[1180px]:col-span-full max-sm:grid-cols-2">
        {INSTRUMENTS.map((m) => (
          <TickerCard key={m.id} meta={m} />
        ))}
      </div>
    </header>
  );
}
