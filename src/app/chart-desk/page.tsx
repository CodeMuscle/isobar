import type { Metadata } from "next";
import { ChartDesk } from "@/components/pages/insights/chart-desk";

export const metadata: Metadata = {
  title: "Chart desk · Isobar",
  description: "Draw an entry, stop and target on gold and let a 5M close fire it.",
};

export default function ChartDeskPage() {
  return <ChartDesk />;
}
