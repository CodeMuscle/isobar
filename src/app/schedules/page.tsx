import type { Metadata } from "next";
import { Schedules } from "@/components/pages/insights/schedules";

export const metadata: Metadata = {
  title: "Saved setups and schedules · Isobar",
  description: "Choose which strategies the runner may trade, and when.",
};

export default function SchedulesPage() {
  return <Schedules />;
}
