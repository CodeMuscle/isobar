import type { Metadata } from "next";
import { StrategyAnalytics } from "@/components/pages/strategy-analytics";

export const metadata: Metadata = {
  title: "Strategy analytics · Isobar",
  description: "Win rate, profit factor, expectancy, drawdown and equity curve per strategy on the paper account.",
};

export default function Page() {
  return <StrategyAnalytics />;
}
