import type { Metadata } from "next";
import { EconomicCalendar } from "@/components/pages/economic-calendar";

export const metadata: Metadata = {
  title: "Economic calendar · Isobar",
  description: "This week's releases in IST with impact, forecasts and countdowns, filtered to what moves gold.",
};

export default function Page() {
  return <EconomicCalendar />;
}
