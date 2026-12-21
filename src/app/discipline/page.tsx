import type { Metadata } from "next";
import { Discipline } from "@/components/pages/discipline";

export const metadata: Metadata = {
  title: "Discipline · Isobar",
  description:
    "Measurable differences between your trading and your rules: entries outside the trade rules, widened stops, over-cap days, quick re-entries, stacked positions and losing runs.",
};

export default function Page() {
  return <Discipline />;
}
