import type { Metadata } from "next";
import { BuildReport } from "@/components/pages/build-report";

export const metadata: Metadata = {
  title: "Strategy & build report · Isobar",
  description:
    "Which strategies make money on all of gold's history, the bot's live results against the backtest, and how the app was built. Refreshed every day.",
};

export default function Page() {
  return <BuildReport />;
}
