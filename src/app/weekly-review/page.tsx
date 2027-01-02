import type { Metadata } from "next";
import { WeeklyReview } from "@/components/pages/weekly-review";

export const metadata: Metadata = {
  title: "Weekly review · Isobar",
  description:
    "One week of paper trading at a time: results, the balance through the week, each day, rules kept or broken, best and worst trades, and your notes.",
};

export default function Page() {
  return <WeeklyReview />;
}
