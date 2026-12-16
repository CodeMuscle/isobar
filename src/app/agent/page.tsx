import type { Metadata } from "next";
import { Agent } from "@/components/pages/agent";

export const metadata: Metadata = {
  title: "AI agent · Isobar",
  description:
    "Chat about the live gold market, plan paper trades and price alerts you confirm, and get a review of your trading.",
};

export default function Page() {
  return <Agent />;
}
