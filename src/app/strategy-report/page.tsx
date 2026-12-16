import type { Metadata } from "next";
import { StrategyReport } from "@/components/pages/strategy-report";

export const metadata: Metadata = {
  title: "Strategy report · Isobar",
  description:
    "Each strategy trades gold on its own daily rule. Daily, weekly and monthly P&L on a calendar, and which strategies to keep, watch or remove.",
};

export default function Page() {
  return <StrategyReport />;
}
