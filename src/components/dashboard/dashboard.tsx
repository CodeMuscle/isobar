"use client";

import { MarketStreamProvider } from "@/hooks/market-stream";
import { useCalendar } from "@/hooks/use-calendar";
import { CalendarPanel } from "./calendar-panel";
import { ChartPanel } from "./chart-panel";
import { Header } from "./header";
import { NewsBand } from "./news-band";
import { PaperDesk } from "./paper-desk";
import { SessionsCard } from "./sessions-card";

export function Dashboard() {
  const cal = useCalendar();
  return (
    <MarketStreamProvider>
      <div className="mx-auto grid max-w-[1760px] gap-4 px-6 py-5 max-sm:gap-3 max-sm:p-3">
        <Header />
        <NewsBand {...cal} />
        <section className="grid grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)] items-stretch gap-4 max-[1020px]:grid-cols-1">
          <ChartPanel />
          <div className="flex flex-col gap-4">
            <PaperDesk events={cal.data?.events ?? []} />
            <SessionsCard />
            <CalendarPanel {...cal} />
          </div>
        </section>
      </div>
      <p className="text-muted-foreground px-3.5 pt-1 pb-6 text-center text-xs">
        Prices: Twelve Data and Coinbase. Calendar: Forex Factory export. Paper trades are simulated and stored in this
        browser. Nothing here is investment advice.
      </p>
    </MarketStreamProvider>
  );
}
