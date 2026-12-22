import type { Metadata } from "next";
import { StrategyOverlap } from "@/components/pages/insights/strategy-overlap";

export const metadata: Metadata = {
  title: "Strategy overlap · Isobar",
  description: "Whether your strategies win and lose on the same days.",
};

export default function StrategyOverlapPage() {
  return <StrategyOverlap />;
}
