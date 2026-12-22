import type { Metadata } from "next";
import { TimeMachine } from "@/components/pages/insights/time-machine";

export const metadata: Metadata = {
  title: "Time machine · Isobar",
  description: "Replay a trading day and see when in the day you make and lose money.",
};

export default function TimeMachinePage() {
  return <TimeMachine />;
}
