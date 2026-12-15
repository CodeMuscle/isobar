import type { Metadata } from "next";
import { AiBrief } from "@/components/pages/ai-brief";

export const metadata: Metadata = {
  title: "AI market brief · Isobar",
  description:
    "A rule-based XAUUSD brief from live candles: direction, confidence, scenarios, levels, indicators, ideas and events.",
};

export default function Page() {
  return <AiBrief />;
}
