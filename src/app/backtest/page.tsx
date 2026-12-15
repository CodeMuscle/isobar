import type { Metadata } from "next";
import { Backtest } from "@/components/pages/backtest";

export const metadata: Metadata = {
  title: "Backtest & replay · Isobar",
  description: "Backtest rulebook strategies on gold history in the browser, with replay and version comparison.",
};

export default function Page() {
  return <Backtest />;
}
