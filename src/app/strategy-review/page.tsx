import type { Metadata } from "next";
import { StrategyReview } from "@/components/pages/strategy-review";

export const metadata: Metadata = {
  title: "Strategy review · Isobar",
  description: "Every strategy backtested each weekend on all of gold's history, with a verdict to keep or switch off.",
};

export default function Page() {
  return <StrategyReview />;
}
