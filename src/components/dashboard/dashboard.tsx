"use client";

import { useCalendar } from "@/hooks/use-calendar";
import { useNews } from "@/hooks/use-news";
import { CalendarPanel } from "./calendar-panel";
import { ChartPanel } from "./chart-panel";
import { Header } from "./header";
import { NewsBand } from "./news-band";
import { NewsPanel } from "./news-panel";
import { OpenPositionsCard, PaperDesk } from "./paper-desk";
import { SessionsCard } from "./sessions-card";

export function Dashboard() {
  const cal = useCalendar();
  const news = useNews();
  return (
    <>
      <main className="enter mx-auto grid max-w-[1760px] gap-6 px-8 py-7 @max-[1100px]:px-6 @max-[640px]:gap-4 @max-[640px]:px-4 @max-[640px]:py-5">
        <Header />
        <NewsBand {...cal} />
        <SessionsCard />
        <section className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-stretch gap-6 @max-[1020px]:grid-cols-1">
          <OpenPositionsCard />
          <PaperDesk events={cal.data?.events ?? []} />
        </section>
        <CalendarPanel {...cal} />
        <section className="grid grid-cols-[minmax(0,2.2fr)_minmax(320px,1fr)] items-start gap-6 @max-[1100px]:grid-cols-1">
          <ChartPanel />
          <NewsPanel {...news} />
        </section>
      </main>
      <p className="text-muted-foreground px-3.5 pt-1 pb-6 text-center text-xs">
        Live data: prices and candles stream from each card&apos;s named source, news from Finnhub, the calendar from
        Forex Factory. Every widget shows when its data is delayed, stale or disconnected. Below the price cards the
        page follows gold only. Strategy setups are pattern detections and paper trades are simulated in this browser.
        Nothing here is investment advice.
      </p>
    </>
  );
}
