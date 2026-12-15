import { INSTRUMENTS } from "@/lib/instruments";
import { IstClock } from "./ist-clock";
import { TickerCard } from "./ticker-card";

export function Header() {
  return (
    <header className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-6 pt-0.5 pb-1 @max-[960px]:grid-cols-1 @max-[960px]:gap-3">
      <IstClock />
      <div className="grid grid-cols-4 gap-2.5 @max-[720px]:grid-cols-2">
        {INSTRUMENTS.map((m) => (
          <TickerCard key={m.id} meta={m} />
        ))}
      </div>
    </header>
  );
}
