import type { Metadata } from "next";
import { SessionClock } from "@/components/pages/session-clock";

export const metadata: Metadata = {
  title: "Gold session clock · Isobar",
  description:
    "World clocks, the busiest window of the gold day, session timeline, session ranges and hourly volatility in IST.",
};

export default function Page() {
  return <SessionClock />;
}
