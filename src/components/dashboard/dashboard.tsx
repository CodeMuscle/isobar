"use client";

import { useCalendar } from "@/hooks/use-calendar";
import { useNews } from "@/hooks/use-news";
import { CalendarPanel } from "./calendar-panel";
import { ChartPanel } from "./chart-panel";
import { Header } from "./header";
import { NewsBand } from "./news-band";
import { NewsPanel } from "./news-panel";
import { PaperDesk } from "./paper-desk";
import { SessionsCard } from "./sessions-card";

export function Dashboard() {
  const cal = useCalendar();
  const news = useNews();
  return (
    <>
      <main className="mx-auto grid max-w-[1760px] gap-4 px-6 py-5 @max-[640px]:gap-3 @max-[640px]:p-3">
        <Header />
        <NewsBand {...cal} />
        <section className="grid grid-cols-[minmax(0,2.4fr)_minmax(340px,1fr)] items-stretch gap-4 @max-[1100px]:grid-cols-1">
          <div className="flex flex-col gap-4">
            <ChartPanel />
            <NewsPanel {...news} />
          </div>
          <div className="flex flex-col gap-4 @min-[720px]:@max-[1100px]:grid @min-[720px]:@max-[1100px]:grid-cols-2 @min-[720px]:@max-[1100px]:items-start">
            <PaperDesk events={cal.data?.events ?? []} />
            <SessionsCard />
            <div className="col-span-full">
              <CalendarPanel {...cal} />
            </div>
          </div>
        </section>
      </main>
      <p className="text-muted-foreground px-3.5 pt-1 pb-6 text-center text-xs">
        Live data: prices and candles stream from each card&apos;s named source, news from Finnhub, the calendar from
        Forex Factory. Every widget shows when its data is delayed, stale or disconnected. Strategy setups are pattern
        detections and paper trades are simulated in this browser. Nothing here is investment advice.
      </p>
    </>
  );
}
